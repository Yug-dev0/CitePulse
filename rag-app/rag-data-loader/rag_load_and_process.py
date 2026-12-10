import logging
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List

# Ensure `rag-app` is importable when executed directly as a script
APP_ROOT = Path(__file__).resolve().parent.parent
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

from langchain_community.document_loaders import PyPDFLoader, UnstructuredPDFLoader
from langchain_community.vectorstores.pgvector import PGVector
from langchain_core.documents import Document
from langchain_experimental.text_splitter import SemanticChunker
from langchain_openai import OpenAIEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.config import (
    CHUNKING_STRATEGY,
    COLLECTION_NAME,
    DATABASE_URL,
    EMBEDDING_MODEL,
    PDF_DIRECTORY,
    require_openai_key,
)

logger = logging.getLogger("uvicorn")


def _clean_text(text: str) -> str:
    """Remove NUL bytes (rejected by Postgres) and normalize excessive whitespace."""
    cleaned = text.replace("\x00", "")
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _load_single_pdf(pdf_path: Path) -> List[Document]:
    """Load a PDF using PyPDFLoader (preserving page numbers), falling back to UnstructuredPDFLoader."""
    docs: List[Document] = []
    try:
        docs = PyPDFLoader(str(pdf_path)).load()
    except Exception as exc:
        logger.warning(f"PyPDFLoader failed on {pdf_path.name} ({exc}); falling back to UnstructuredPDFLoader.")

    # Fall back to UnstructuredPDFLoader if PyPDFLoader yielded no meaningful text
    total_chars = sum(len(d.page_content.strip()) for d in docs)
    if total_chars == 0:
        try:
            docs = UnstructuredPDFLoader(str(pdf_path)).load()
        except Exception as exc:
            logger.error(f"UnstructuredPDFLoader also failed on {pdf_path.name}: {exc}")
            return []

    cleaned_docs: List[Document] = []
    for doc in docs:
        content = _clean_text(doc.page_content)
        if not content:
            continue
        metadata = dict(doc.metadata or {})
        metadata["source"] = str(pdf_path)
        metadata["filename"] = pdf_path.name
        if "page" in metadata and isinstance(metadata["page"], int):
            metadata["page_number"] = metadata["page"] + 1
        cleaned_docs.append(Document(page_content=content, metadata=metadata))
    return cleaned_docs


def ingest_pdfs(
    pdf_dir: Path = PDF_DIRECTORY,
    collection_name: str = COLLECTION_NAME,
    connection_string: str = DATABASE_URL,
    chunking_strategy: str = CHUNKING_STRATEGY,
) -> Dict[str, Any]:
    """Load, chunk, embed, and store all PDFs from `pdf_dir` into PostgreSQL PGVector."""
    require_openai_key()

    pdf_files = sorted(
        p for p in Path(pdf_dir).glob("**/*.pdf")
        if p.is_file()
    )
    if not pdf_files:
        raise ValueError(f"No PDF files found in {pdf_dir}. Upload at least one PDF before indexing.")

    all_docs: List[Document] = []
    files_processed: List[str] = []
    skipped_files: List[str] = []

    for pdf_path in pdf_files:
        loaded = _load_single_pdf(pdf_path)
        if loaded:
            all_docs.extend(loaded)
            files_processed.append(pdf_path.name)
        else:
            skipped_files.append(pdf_path.name)

    if not all_docs:
        raise ValueError("None of the PDF files contained extractable text.")

    embeddings = OpenAIEmbeddings(model=EMBEDDING_MODEL)

    if chunking_strategy == "semantic":
        splitter = SemanticChunker(embeddings=embeddings)
    else:
        splitter = RecursiveCharacterTextSplitter(
            chunk_size=1000,
            chunk_overlap=200,
            separators=["\n\n", "\n", ". ", " ", ""],
        )

    chunks = splitter.split_documents(all_docs)
    chunks = [c for c in chunks if c.page_content and c.page_content.strip()]

    if not chunks:
        raise ValueError("Document splitting produced zero non-empty chunks.")

    for idx, chunk in enumerate(chunks):
        chunk.metadata["chunk_index"] = idx

    PGVector.from_documents(
        documents=chunks,
        embedding=embeddings,
        collection_name=collection_name,
        connection_string=connection_string,
        pre_delete_collection=True,
    )

    return {
        "files_processed": files_processed,
        "skipped_files": skipped_files,
        "pages_loaded": len(all_docs),
        "chunks_created": len(chunks),
        "chunking_strategy": chunking_strategy,
    }


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    stats = ingest_pdfs()
    print(
        f"Indexed {stats['chunks_created']} chunks from {len(stats['files_processed'])} PDF(s) "
        f"({stats['pages_loaded']} pages). Skipped: {stats['skipped_files']}"
    )
