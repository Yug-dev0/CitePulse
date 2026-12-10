import os
from pathlib import Path
from dotenv import load_dotenv

APP_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = APP_ROOT / ".env"
load_dotenv(dotenv_path=ENV_PATH)

PDF_DIRECTORY = Path(os.getenv("PDF_DIRECTORY", str(APP_ROOT / "pdf-documents"))).resolve()
PDF_DIRECTORY.mkdir(parents=True, exist_ok=True)

COLLECTION_NAME = os.getenv("PGVECTOR_COLLECTION", "collection164")
DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg://postgres:super4869@localhost:5432/rag",
)
CHAT_HISTORY_DB_URL = os.getenv(
    "CHAT_HISTORY_DB_URL",
    "postgresql+psycopg://postgres:super4869@localhost:5432/pdf_rag_history",
)

CHAT_MODEL = os.getenv("OPENAI_CHAT_MODEL", "gpt-4o-mini")
EMBEDDING_MODEL = os.getenv("OPENAI_EMBEDDING_MODEL", "text-embedding-ada-002")
CHUNKING_STRATEGY = os.getenv("CHUNKING_STRATEGY", "recursive").lower()

CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:3001").split(",")
    if origin.strip()
]


def is_openai_key_configured() -> bool:
    """Reload .env and return True if OPENAI_API_KEY is set and not a placeholder value."""
    load_dotenv(dotenv_path=ENV_PATH, override=True)
    key = os.getenv("OPENAI_API_KEY", "").strip()
    if not key:
        return False
    placeholders = {
        "your-openai-api-key-here",
        "sk-replace-with-your-openai-api-key",
        "sk-your-openai-api-key",
    }
    return key not in placeholders and not key.startswith("sk-replace")


def require_openai_key() -> None:
    """Raise a clear error when OPENAI_API_KEY is missing or still a placeholder."""
    if not is_openai_key_configured():
        raise ValueError(
            "OPENAI_API_KEY is not configured. Please set a valid OpenAI API key in rag-app/.env and restart/reload the backend."
        )
