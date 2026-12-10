<div align="center">

<img src="assets/citepulse-banner.svg" alt="CitePulse — Multi-PDF Generative AI RAG Assistant" width="100%" />

<br />

# ⚡ CitePulse — Multi-PDF Generative AI RAG Assistant

**Full-stack Retrieval-Augmented Generation (RAG) workspace for querying multiple PDFs with real-time SSE token streaming, PostgreSQL-backed conversational memory, and inspectable page-level citations.**

[![Python](https://img.shields.io/badge/Python-3.11%20%7C%203.12-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-LangServe-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![LangChain](https://img.shields.io/badge/LangChain-RAG-1C3C3C?style=for-the-badge&logo=langchain&logoColor=white)](https://www.langchain.com/)
[![React](https://img.shields.io/badge/React-18%20%2B%20TypeScript-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)
[![License: MIT](https://img.shields.io/badge/License-MIT-FF2E8B?style=for-the-badge)](LICENSE)

[Overview](#-overview) · [Features](#-key-features) · [UI Showcase](#%EF%B8%8F-ui-showcase) · [Architecture](#%EF%B8%8F-architecture) · [Quick Start](#-getting-started) · [API Reference](#-api-reference) · [Author](#-author)

</div>

---

## 📌 Overview

**CitePulse** lets you upload a corpus of PDF documents, automatically parse and embed them into **PostgreSQL (`pgvector`)**, and query across all documents in a fast, transparent **Search Space**. Unlike black-box chatbots, CitePulse surfaces **clickable `[1] [2]` page citations** and lets you inspect the exact retrieved vector chunk excerpt side-by-side with the generated answer.

---

## ✨ Key Features

- **⚡ Interactive Landing Page + Live Search Space**: Modern editorial UI featuring an interactive RAG console demo, orbital pipeline visualizer, and a dedicated multi-PDF workspace (`#workspace`).
- **📚 Multi-PDF Ingestion with Page Metadata**: Parses PDFs via `PyPDFLoader` (preserving exact `page_number` metadata) with automatic fallback to `UnstructuredPDFLoader`, NUL-byte sanitization, and configurable `RecursiveCharacterTextSplitter` or `SemanticChunker`.
- **🎯 High-Precision Retrieval (`MultiQuery` + `MMR`)**: Expands user questions with `MultiQueryRetriever`, searches `PGVector` using Maximal Marginal Relevance (`MMR`) to reduce redundancy, deduplicates retrieved chunks, and guards against empty vector stores.
- **🧠 Smart Conversational Memory**: Stores session history in PostgreSQL via `SQLChatMessageHistory` (`RunnableWithMessageHistory`) and skips redundant rephrasing on the first turn while contextualizing follow-ups using recent turns.
- **🔴 Real-Time SSE Token Streaming**: Streams tokens and retrieved document chunks from LangServe (`/rag/stream`) to React via `@microsoft/fetch-event-source` with clean HTTP error handling.
- **🔎 Live Citation Inspector & Corpus Manager**: Click any `[1] filename · p.X` citation pill to inspect the exact retrieved `pgvector` chunk excerpt and open the source PDF, or filter, upload, re-index, and delete PDFs right from the sidebar.

---

## 🖼️ UI Showcase

### 1. Landing Page & Interactive Demo Console

<img src="assets/citepulse-landing.png" alt="CitePulse Landing Page & Interactive Console" width="100%" />

### 2. Multi-PDF Search Space & Live Citation Inspector

<img src="assets/citepulse-workspace.png" alt="CitePulse Search Space & Live Citation Inspector" width="100%" />

---

## 🏗️ Architecture

```mermaid
flowchart LR
    subgraph Client["Frontend (React 18 + TypeScript + Tailwind)"]
        LP["Landing Page (/)"]
        WS["Search Space (#workspace)"]
        CI["Live Citation Inspector"]
    end

    subgraph Backend["Backend (FastAPI + LangServe)"]
        Health["GET /health & /documents"]
        Upload["POST /upload & DELETE /documents/{name}"]
        Ingest["POST /load-and-process-pdfs\n(Worker Thread)"]
        Stream["POST /rag/stream (SSE)"]
        Static["GET /rag/static/{file}"]
        Branch{"Has Chat\nHistory?"}
        Rephrase["Standalone Question\nRewriter"]
        MQR["MultiQueryRetriever\n+ MMR Search"]
        LLM["ChatOpenAI (gpt-4o-mini)"]
    end

    subgraph Storage["PostgreSQL + Filesystem"]
        PGV[("rag DB (pgvector)\nEmbeddings + Chunk Metadata")]
        PGH[("pdf_rag_history DB\nSession Message Store")]
        Files["rag-app/pdf-documents/"]
    end

    LP -->|Open Search Space| WS
    WS -->|Upload / Delete PDFs| Upload --> Files
    WS -->|Trigger Indexing| Ingest -->|PyPDFLoader / Unstructured\n+ Chunking + Embeddings| PGV
    WS -->|Query Stream| Stream --> Branch
    Branch <--> PGH
    Branch -->|Yes| Rephrase --> MQR
    Branch -->|No| MQR
    MQR <--> PGV
    MQR --> LLM -->|Streamed Tokens + Chunk Metadata| WS
    WS -->|Select Citation Pill| CI
    CI -->|Open Source PDF| Static --> Files
```

---

## 🛠️ Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **LLM & Embeddings** | OpenAI `gpt-4o-mini` (streaming), `text-embedding-ada-002` (configurable via `.env`) |
| **AI Orchestration** | LangChain, LangServe, `MultiQueryRetriever`, `RunnableBranch`, `RunnableWithMessageHistory` |
| **Document Processing** | `PyPDFLoader`, `UnstructuredPDFLoader` fallback, `RecursiveCharacterTextSplitter`, `SemanticChunker` |
| **Backend API** | FastAPI, Uvicorn, Pydantic v2, SQLAlchemy, Python `3.11–3.12` |
| **Database & Vector Store** | PostgreSQL (`>=15`), `pgvector`, `psycopg` (v3) |
| **Frontend** | React 18, TypeScript, Tailwind CSS, `@microsoft/fetch-event-source`, `react-toastify`, Material Symbols |
| **Tooling & Deployment** | Poetry / `uv`, npm, Docker |

---

## 📁 Project Structure

```text
CitePulse/
├── LICENSE                                  # MIT License (Yug Patel)
├── README.md                                # Project documentation
├── assets/
│   ├── citepulse-banner.svg                 # CitePulse README banner
│   ├── citepulse-landing.png                # Landing page & interactive demo console screenshot
│   └── citepulse-workspace.png              # Search Space & Live Citation Inspector screenshot
└── rag-app/
    ├── Dockerfile                           # Container image for FastAPI/LangServe backend
    ├── pyproject.toml                       # Poetry metadata & Python dependencies
    ├── poetry.lock                          # Locked dependencies
    ├── .env.example                         # Environment variable template
    ├── app/
    │   ├── config.py                        # Env loading, DB/model config & OpenAI key validation
    │   ├── server.py                        # FastAPI endpoints (/health, /documents, /upload, /rag/*)
    │   └── rag_chain.py                     # MMR MultiQuery RAG pipeline, citations & Postgres history
    ├── rag-data-loader/
    │   └── rag_load_and_process.py          # PDF loader, sanitizer, chunker & PGVector ingestion
    ├── pdf-documents/                       # Stored/uploaded PDF corpus (includes sample PDFs)
    └── frontend/                            # React + TypeScript + Tailwind CSS UI
        ├── public/
        │   ├── index.html                   # CitePulse fonts & metadata
        │   └── manifest.json
        ├── tailwind.config.js               # CitePulse light/dark & electric-pink theme tokens
        └── src/
            ├── App.tsx                      # Landing / Search Space view router & health sync
            ├── types.ts                     # Shared TypeScript interfaces
            └── components/
                ├── LandingPage.tsx          # Interactive CitePulse landing page & demo console
                └── SearchWorkspace.tsx      # Corpus manager, streaming console & citation inspector
```

---

## ⚙️ Prerequisites

- **Python** `>=3.11, <3.13`
- **Poetry** (or `uv` / `pip`)
- **Node.js** `>=18` and **npm**
- **PostgreSQL** (`>=15`) with the **`pgvector`** extension installed
- **OpenAI API Key**

---

## 🚀 Getting Started

### 1. Clone the Repository

```bash
git clone https://github.com/Yug-dev0/CitePulse.git
cd CitePulse
```

### 2. Configure PostgreSQL & `pgvector`

Create the two databases required by CitePulse (`rag` for vector embeddings and `pdf_rag_history` for conversation memory) and enable the `vector` extension in `rag`:

```sql
CREATE DATABASE rag;
CREATE DATABASE pdf_rag_history;

\c rag
CREATE EXTENSION IF NOT EXISTS vector;
```

### 3. Configure Environment Variables

Copy the example environment file into `rag-app/.env`:

```bash
cp rag-app/.env.example rag-app/.env
```

Update `rag-app/.env`:

```env
OPENAI_API_KEY=sk-your-openai-api-key
DATABASE_URL=postgresql+psycopg://postgres:super4869@localhost:5432/rag
CHAT_HISTORY_DB_URL=postgresql+psycopg://postgres:super4869@localhost:5432/pdf_rag_history
CORS_ORIGINS=http://localhost:3000,http://localhost:3001

# Optional tuning
# OPENAI_CHAT_MODEL=gpt-4o-mini
# OPENAI_EMBEDDING_MODEL=text-embedding-ada-002
# CHUNKING_STRATEGY=recursive   # or "semantic"
# RAG_TOP_K=8
```

### 4. Backend Setup & Run

```bash
cd rag-app
poetry install
```

*(Optional CLI indexing before starting the server — you can also click **Index PDFs** directly in the UI):*

```bash
poetry run python ./rag-data-loader/rag_load_and_process.py
```

Start the FastAPI / LangServe backend:

```bash
poetry run uvicorn app.server:app --reload --host 0.0.0.0 --port 8000
```

- **Swagger API Docs**: `http://localhost:8000/docs`
- **Health Check**: `http://localhost:8000/health`
- **LangServe Playground**: `http://localhost:8000/rag/playground/`

### 5. Frontend Setup & Run

In a second terminal:

```bash
cd rag-app/frontend
npm install
npm start
```

- **Landing Page**: `http://localhost:3000`
- **Search Space**: `http://localhost:3000/#workspace`

> **Tip:** To point the frontend at a non-default backend port, run `REACT_APP_API_URL=http://localhost:8001 npm start` and add your frontend origin to `CORS_ORIGINS`.

### 🐳 Docker Backend (Optional)

```bash
cd rag-app
docker build -t citepulse-backend .
docker run -p 8080:8080 --env-file .env citepulse-backend
```

---

## 🔌 API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Redirects to Swagger UI (`/docs`) |
| `GET` | `/health` | Returns PostgreSQL DB connectivity, `OPENAI_API_KEY` status, PDF count, and indexed chunks |
| `GET` | `/documents` | Lists PDFs in `pdf-documents/` with file size, modified timestamp, and chunk count |
| `POST` | `/upload` | Validates and uploads `.pdf` files into `pdf-documents/` |
| `DELETE` | `/documents/{filename}` | Deletes a PDF from disk and removes its vectors from `PGVector` |
| `POST` | `/load-and-process-pdfs` | Parses, chunks, embeds, and indexes PDFs in a non-blocking worker thread |
| `DELETE` | `/chat-history/{session_id}` | Clears stored PostgreSQL conversation history for a session |
| `POST` | `/rag/stream` | Streams LLM answers and retrieved chunk metadata via SSE (LangServe) |
| `POST` | `/rag/invoke` | Non-streaming RAG invocation endpoint (LangServe) |
| `GET` | `/rag/static/{filename}` | Serves/downloads indexed PDF files for clickable citations |

---

## 👤 Author

**Yug Patel**
- GitHub: [@Yug-dev0](https://github.com/Yug-dev0)
- Email: [yug.dev04@gmail.com](mailto:yug.dev04@gmail.com)

---

## 📄 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
