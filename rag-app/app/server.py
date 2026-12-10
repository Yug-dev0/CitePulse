import asyncio
import importlib.util
import logging
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from langserve import add_routes
from sqlalchemy import create_engine, text
from starlette.staticfiles import StaticFiles

from app.config import (
    APP_ROOT,
    CHAT_HISTORY_DB_URL,
    CHAT_MODEL,
    COLLECTION_NAME,
    CORS_ORIGINS,
    DATABASE_URL,
    EMBEDDING_MODEL,
    PDF_DIRECTORY,
    is_openai_key_configured,
)
from app.rag_chain import final_chain, get_indexed_chunk_count, refresh_vector_store

logger = logging.getLogger("uvicorn")

app = FastAPI(
    title="CitePulse API",
    description="Multi-PDF Retrieval-Augmented Generation API powered by FastAPI, LangChain, LangServe, and PGVector.",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/rag/static", StaticFiles(directory=str(PDF_DIRECTORY)), name="static")


@app.middleware("http")
async def guard_rag_without_openai_key(request: Request, call_next):
    if request.method == "POST" and request.url.path in {"/rag/stream", "/rag/invoke", "/rag/batch"}:
        if not is_openai_key_configured():
            return JSONResponse(
                status_code=400,
                content={
                    "detail": "OPENAI_API_KEY is not configured. Please set a valid OpenAI API key in rag-app/.env."
                },
            )
    return await call_next(request)

_vector_engine = create_engine(DATABASE_URL, pool_pre_ping=True)
_history_engine = create_engine(CHAT_HISTORY_DB_URL, pool_pre_ping=True)


def _load_ingest_fn():
    loader_path = APP_ROOT / "rag-data-loader" / "rag_load_and_process.py"
    spec = importlib.util.spec_from_file_location("rag_load_and_process", str(loader_path))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load ingestion module at {loader_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.ingest_pdfs


def _get_chunk_counts_by_filename() -> Dict[str, int]:
    """Query PGVector metadata to count indexed chunks per PDF filename."""
    try:
        with _vector_engine.connect() as conn:
            rows = conn.execute(
                text(
                    """
                    SELECT
                        COALESCE(
                            e.cmetadata::jsonb->>'filename',
                            regexp_replace(COALESCE(e.cmetadata::jsonb->>'source', ''), '^.*[/\\\\]', '')
                        ) AS filename,
                        COUNT(*) AS cnt
                    FROM langchain_pg_embedding e
                    JOIN langchain_pg_collection c ON e.collection_id = c.uuid
                    WHERE c.name = :collection_name
                    GROUP BY 1
                    """
                ),
                {"collection_name": COLLECTION_NAME},
            ).fetchall()
            return {str(row[0]): int(row[1]) for row in rows if row[0]}
    except Exception:
        return {}


@app.get("/")
async def redirect_root_to_docs():
    return RedirectResponse("/docs")


@app.get("/health")
async def health_check():
    vector_db_ok = False
    history_db_ok = False
    try:
        with _vector_engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        vector_db_ok = True
    except Exception as exc:
        logger.warning(f"Vector DB health check failed: {exc}")

    try:
        with _history_engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        history_db_ok = True
    except Exception as exc:
        logger.warning(f"History DB health check failed: {exc}")

    pdfs = list(PDF_DIRECTORY.glob("*.pdf"))
    return {
        "status": "ok" if (vector_db_ok and history_db_ok) else "degraded",
        "vector_db": vector_db_ok,
        "history_db": history_db_ok,
        "openai_configured": is_openai_key_configured(),
        "pdf_count": len(pdfs),
        "indexed_chunks": get_indexed_chunk_count() if vector_db_ok else 0,
        "chat_model": CHAT_MODEL,
        "embedding_model": EMBEDDING_MODEL,
    }


@app.get("/documents")
async def list_documents():
    chunk_counts = _get_chunk_counts_by_filename()
    documents = []
    for path in sorted(PDF_DIRECTORY.glob("*.pdf"), key=lambda p: p.name.lower()):
        if not path.is_file():
            continue
        stat = path.stat()
        documents.append(
            {
                "filename": path.name,
                "size_bytes": stat.st_size,
                "modified_at": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
                "chunk_count": chunk_counts.get(path.name, 0),
                "url": f"/rag/static/{path.name}",
            }
        )
    return {
        "documents": documents,
        "total_files": len(documents),
        "total_indexed_chunks": sum(chunk_counts.values()),
    }


@app.delete("/documents/{filename}")
async def delete_document(filename: str):
    safe_name = os.path.basename(filename)
    if not safe_name or safe_name != filename or not safe_name.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Invalid PDF filename.")

    target_path = (PDF_DIRECTORY / safe_name).resolve()
    if target_path.parent != PDF_DIRECTORY or not target_path.exists():
        raise HTTPException(status_code=404, detail=f"Document '{safe_name}' not found.")

    target_path.unlink()

    deleted_chunks = 0
    try:
        with _vector_engine.begin() as conn:
            result = conn.execute(
                text(
                    """
                    DELETE FROM langchain_pg_embedding e
                    USING langchain_pg_collection c
                    WHERE e.collection_id = c.uuid
                      AND c.name = :collection_name
                      AND (
                          e.cmetadata::jsonb->>'filename' = :filename
                          OR regexp_replace(COALESCE(e.cmetadata::jsonb->>'source', ''), '^.*[/\\\\]', '') = :filename
                      )
                    """
                ),
                {"collection_name": COLLECTION_NAME, "filename": safe_name},
            )
            deleted_chunks = result.rowcount or 0
        refresh_vector_store()
    except Exception as exc:
        logger.warning(f"Failed to remove vector embeddings for {safe_name}: {exc}")

    return {
        "message": f"Deleted '{safe_name}'.",
        "filename": safe_name,
        "deleted_chunks": deleted_chunks,
    }


@app.post("/upload")
async def upload_files(files: list[UploadFile] = File(...)):
    if not files:
        raise HTTPException(status_code=400, detail="No files provided.")

    uploaded_files = []
    for file in files:
        safe_name = os.path.basename(file.filename or "").strip()
        if not safe_name:
            raise HTTPException(status_code=400, detail="Uploaded file is missing a filename.")
        if not safe_name.lower().endswith(".pdf"):
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file '{safe_name}'. Only .pdf files are allowed.",
            )

        file_path = (PDF_DIRECTORY / safe_name).resolve()
        if file_path.parent != PDF_DIRECTORY:
            raise HTTPException(status_code=400, detail="Invalid filename path.")

        try:
            with open(file_path, "wb") as buffer:
                shutil.copyfileobj(file.file, buffer)
            if file_path.stat().st_size == 0:
                file_path.unlink(missing_ok=True)
                raise HTTPException(status_code=400, detail=f"Uploaded file '{safe_name}' is empty.")
            uploaded_files.append(safe_name)
            logger.info(f"Uploaded file: {safe_name}")
        except HTTPException:
            raise
        except Exception as exc:
            logger.error(f"Error saving file {safe_name}: {exc}")
            raise HTTPException(status_code=500, detail=f"Could not save '{safe_name}': {exc}")
        finally:
            await file.close()

    return JSONResponse(
        content={
            "message": f"Uploaded {len(uploaded_files)} PDF file(s) successfully.",
            "filenames": uploaded_files,
        },
        status_code=200,
    )


@app.post("/load-and-process-pdfs")
async def load_and_process_pdfs():
    try:
        ingest_fn = _load_ingest_fn()
        stats = await asyncio.to_thread(ingest_fn)
        refresh_vector_store()
        output_summary = (
            f"Indexed {stats['chunks_created']} chunks from {len(stats['files_processed'])} PDF(s) "
            f"({stats['pages_loaded']} pages)."
        )
        logger.info(output_summary)
        return JSONResponse(
            content={
                "message": "PDFs loaded and processed successfully",
                "output": output_summary,
                **stats,
            },
            status_code=200,
        )
    except ValueError as exc:
        logger.warning(f"PDF processing validation error: {exc}")
        return JSONResponse(
            content={"error": "Configuration or input error", "details": str(exc)},
            status_code=400,
        )
    except Exception as exc:
        logger.error(f"Unexpected error during PDF ingestion: {exc}", exc_info=True)
        return JSONResponse(
            content={"error": "Failed to process PDFs", "details": str(exc)},
            status_code=500,
        )


@app.delete("/chat-history/{session_id}")
async def clear_chat_history(session_id: str):
    try:
        with _history_engine.begin() as conn:
            conn.execute(
                text("DELETE FROM message_store WHERE session_id = :session_id"),
                {"session_id": session_id},
            )
    except Exception as exc:
        logger.debug(f"Could not clear chat history for {session_id} (table may not exist yet): {exc}")
    return {"message": "Chat history cleared", "session_id": session_id}


add_routes(app, final_chain, path="/rag")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
