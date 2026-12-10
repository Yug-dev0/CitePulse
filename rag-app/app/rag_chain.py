import logging
import os
import threading
from operator import itemgetter
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, TypedDict

from langchain.prompts import PromptTemplate
from langchain.retrievers.multi_query import MultiQueryRetriever
from langchain_community.chat_message_histories import SQLChatMessageHistory
from langchain_community.vectorstores.pgvector import PGVector
from langchain_core.documents import Document
from langchain_core.messages import get_buffer_string
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import RunnableBranch, RunnableLambda, RunnableParallel
from langchain_core.runnables.history import RunnableWithMessageHistory
from langchain_openai import ChatOpenAI, OpenAIEmbeddings
from pydantic import SecretStr
from sqlalchemy import create_engine, text

from app.config import (
    CHAT_HISTORY_DB_URL,
    CHAT_MODEL,
    COLLECTION_NAME,
    DATABASE_URL,
    EMBEDDING_MODEL,
    require_openai_key,
)

logger = logging.getLogger("uvicorn")

MAX_CONTEXT_CHUNKS = int(os.getenv("RAG_TOP_K", "8"))

_store_lock = threading.Lock()
_vector_store: Optional[PGVector] = None
_cached_api_key: Optional[str] = None
_db_engine = create_engine(DATABASE_URL, pool_pre_ping=True)


def _get_api_key_for_init() -> str:
    """Provide env key or non-empty sentinel so FastAPI can boot and report /health if unconfigured."""
    return os.getenv("OPENAI_API_KEY", "").strip() or "sk-not-configured"


streaming_llm = ChatOpenAI(
    temperature=0,
    model=CHAT_MODEL,
    streaming=True,
    api_key=_get_api_key_for_init(),
)

rephrase_llm = ChatOpenAI(
    temperature=0,
    model=CHAT_MODEL,
    streaming=False,
    api_key=_get_api_key_for_init(),
)


def _sync_runtime_api_key() -> None:
    """Keep cached LLM and embedding clients aligned with live .env updates."""
    global _cached_api_key, _vector_store
    current_key = _get_api_key_for_init()
    if current_key != _cached_api_key:
        streaming_llm.openai_api_key = SecretStr(current_key)
        rephrase_llm.openai_api_key = SecretStr(current_key)
        _vector_store = None
        _cached_api_key = current_key


def get_vector_store(force_refresh: bool = False) -> PGVector:
    """Return a cached PGVector instance, refreshing on demand after re-indexing or key changes."""
    global _vector_store, _cached_api_key
    with _store_lock:
        current_key = _get_api_key_for_init()
        if _vector_store is None or force_refresh or current_key != _cached_api_key:
            _cached_api_key = current_key
            streaming_llm.openai_api_key = SecretStr(current_key)
            rephrase_llm.openai_api_key = SecretStr(current_key)
            _vector_store = PGVector(
                collection_name=COLLECTION_NAME,
                connection_string=DATABASE_URL,
                embedding_function=OpenAIEmbeddings(
                    model=EMBEDDING_MODEL,
                    api_key=current_key,
                ),
            )
        return _vector_store


def refresh_vector_store() -> PGVector:
    """Force-refresh the PGVector store handle after documents are indexed or deleted."""
    return get_vector_store(force_refresh=True)


def get_indexed_chunk_count() -> int:
    """Return the number of indexed chunks in the active PGVector collection."""
    try:
        with _db_engine.connect() as conn:
            row = conn.execute(
                text(
                    """
                    SELECT COUNT(e.uuid)
                    FROM langchain_pg_embedding e
                    JOIN langchain_pg_collection c ON e.collection_id = c.uuid
                    WHERE c.name = :collection_name
                    """
                ),
                {"collection_name": COLLECTION_NAME},
            ).scalar()
            return int(row or 0)
    except Exception:
        return 0


def _deduplicate_documents(docs: List[Document], limit: int = MAX_CONTEXT_CHUNKS) -> List[Document]:
    """Deduplicate retrieved chunks while preserving order and limiting count."""
    seen: set[Tuple[str, Any, str]] = set()
    unique_docs: List[Document] = []
    for doc in docs:
        meta = doc.metadata or {}
        source = str(meta.get("filename") or Path(str(meta.get("source", ""))).name)
        page = meta.get("page_number") or meta.get("page")
        content_sig = doc.page_content.strip()[:200]
        key = (source, page, content_sig)
        if key in seen:
            continue
        seen.add(key)
        unique_docs.append(doc)
        if len(unique_docs) >= limit:
            break
    return unique_docs


def _format_docs_for_prompt(docs: List[Document]) -> str:
    """Format retrieved chunks with readable source and page headers."""
    if not docs:
        return "NO_RELEVANT_DOCUMENTS_FOUND"

    formatted_parts: List[str] = []
    for idx, doc in enumerate(docs, start=1):
        meta = doc.metadata or {}
        filename = meta.get("filename") or Path(str(meta.get("source", "Unknown"))).name or "Unknown"
        page = meta.get("page_number")
        if page is None and isinstance(meta.get("page"), int):
            page = meta["page"] + 1
        page_label = f" | Page {page}" if page is not None else ""
        formatted_parts.append(f"[{idx}] Source: {filename}{page_label}\n{doc.page_content.strip()}")
    return "\n\n---\n\n".join(formatted_parts)


def _build_multiquery_retriever() -> MultiQueryRetriever:
    store = get_vector_store()
    base_retriever = store.as_retriever(
        search_type="mmr",
        search_kwargs={"k": 6, "fetch_k": 20, "lambda_mult": 0.7},
    )
    return MultiQueryRetriever.from_llm(retriever=base_retriever, llm=rephrase_llm)


def _retrieve_documents(question: str) -> List[Document]:
    """Synchronously retrieve and deduplicate relevant PDF chunks for a question."""
    require_openai_key()
    _sync_runtime_api_key()
    if get_indexed_chunk_count() == 0:
        return []
    try:
        retriever = _build_multiquery_retriever()
        docs = retriever.invoke(question)
        return _deduplicate_documents(docs)
    except Exception as exc:
        logger.warning(f"MultiQueryRetriever failed ({exc}); falling back to direct MMR search.")
        store = get_vector_store()
        docs = store.max_marginal_relevance_search(question, k=MAX_CONTEXT_CHUNKS, fetch_k=20)
        return _deduplicate_documents(docs)


async def _aretrieve_documents(question: str) -> List[Document]:
    """Asynchronously retrieve and deduplicate relevant PDF chunks for a question."""
    require_openai_key()
    _sync_runtime_api_key()
    if get_indexed_chunk_count() == 0:
        return []
    try:
        retriever = _build_multiquery_retriever()
        docs = await retriever.ainvoke(question)
        return _deduplicate_documents(docs)
    except Exception as exc:
        logger.warning(f"Async MultiQueryRetriever failed ({exc}); falling back to direct similarity search.")
        store = get_vector_store()
        docs = await store.asimilarity_search(question, k=MAX_CONTEXT_CHUNKS)
        return _deduplicate_documents(docs)


SYSTEM_PROMPT = """You are CitePulse, a precise and helpful Retrieval-Augmented Generation assistant that answers questions from uploaded PDF documents.

Guidelines:
1. Ground your answer primarily in the retrieved context excerpts below.
2. Cite the supporting document filename and page number inline when available (e.g., `[John_F_Kennedy.pdf, p. 4]`).
3. Structure answers clearly using concise Markdown (bullet points, numbered steps, or short headings when helpful).
4. If the context is `NO_RELEVANT_DOCUMENTS_FOUND` or does not contain enough information to answer the question, explicitly state that the uploaded PDFs do not cover that point—never invent citations. You may then briefly offer general background knowledge clearly labeled as **General Knowledge (outside uploaded PDFs)**.

Retrieved Context:
{context}

Question: {question}
"""

ANSWER_PROMPT = ChatPromptTemplate.from_template(SYSTEM_PROMPT)


class RagInput(TypedDict):
    question: str


# Initialize vector store handle at startup (non-fatal if DB hasn't been populated yet)
try:
    get_vector_store()
except Exception as e:
    logger.error(f"Vector Store Initialization Error: {e}")

template_with_history = """Given the following conversation history and a follow-up question, rewrite the follow-up question to be a clear standalone question in its original language. Preserve all specific entity names and technical terms.

Chat History:
{chat_history}

Follow Up Input: {question}
Standalone question:"""

standalone_question_prompt = PromptTemplate.from_template(template_with_history)

standalone_question_chain = RunnableBranch(
    (
        lambda x: bool(x.get("chat_history")),
        {
            "question": itemgetter("question"),
            "chat_history": lambda x: get_buffer_string(x["chat_history"][-6:]),
        }
        | standalone_question_prompt
        | rephrase_llm
        | StrOutputParser(),
    ),
    itemgetter("question"),
)

retrieval_step = RunnableParallel(
    docs=itemgetter("question") | RunnableLambda(func=_retrieve_documents, afunc=_aretrieve_documents),
    question=itemgetter("question"),
)

rag_core_chain = (
    retrieval_step
    | RunnableParallel(
        context=lambda x: _format_docs_for_prompt(x["docs"]),
        question=itemgetter("question"),
        docs=itemgetter("docs"),
    )
    | RunnableParallel(
        answer=(ANSWER_PROMPT | streaming_llm),
        docs=itemgetter("docs"),
    )
).with_types(input_type=RagInput)


def _prepare_input(payload: Dict[str, Any]) -> Dict[str, Any]:
    require_openai_key()
    _sync_runtime_api_key()
    return payload


def get_session_history(session_id: str) -> SQLChatMessageHistory:
    return SQLChatMessageHistory(
        connection=CHAT_HISTORY_DB_URL,
        session_id=session_id,
        async_mode=True,
    )


final_chain = RunnableWithMessageHistory(
    runnable=RunnableLambda(_prepare_input) | RunnableParallel(question=standalone_question_chain) | rag_core_chain,
    input_messages_key="question",
    history_messages_key="chat_history",
    output_messages_key="answer",
    get_session_history=get_session_history,
)
