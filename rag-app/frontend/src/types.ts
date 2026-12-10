export const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000';

export interface RetrievedChunk {
  id: string;
  filename: string;
  pageNumber: number | null;
  chunkIndex: number | null;
  excerpt: string;
}

export interface SourceRef {
  filename: string;
  pages: number[];
}

export interface ChatMessage {
  id: string;
  message: string;
  isUser: boolean;
  isError?: boolean;
  sources?: SourceRef[];
  chunks?: RetrievedChunk[];
}

export interface DocumentItem {
  filename: string;
  size_bytes: number;
  modified_at: string;
  chunk_count: number;
  url: string;
}

export interface HealthStatus {
  status: string;
  vector_db: boolean;
  history_db: boolean;
  openai_configured: boolean;
  pdf_count: number;
  indexed_chunks: number;
  chat_model: string;
  embedding_model: string;
}
