import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchEventSource } from '@microsoft/fetch-event-source';
import { toast } from 'react-toastify';
import { v4 as uuidv4 } from 'uuid';
import {
  API_BASE_URL,
  ChatMessage,
  DocumentItem,
  HealthStatus,
  RetrievedChunk,
  SourceRef,
} from '../types';

interface SearchWorkspaceProps {
  health: HealthStatus | null;
  documents: DocumentItem[];
  backendOffline: boolean;
  onRefreshStatus: () => Promise<void>;
  onBackToLanding: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function extractFilename(source: string): string {
  return source.split(/[/\\]/).pop() || source;
}

function extractChunks(incomingDocs: any[] = []): RetrievedChunk[] {
  return incomingDocs
    .map((doc, idx) => {
      const meta = doc?.metadata || {};
      const rawName = meta.filename || meta.source || '';
      if (!rawName) return null;
      const filename = extractFilename(String(rawName));
      const pageNumber =
        typeof meta.page_number === 'number'
          ? meta.page_number
          : typeof meta.page === 'number'
          ? meta.page + 1
          : null;
      const chunkIndex = typeof meta.chunk_index === 'number' ? meta.chunk_index : null;
      const excerpt = String(doc?.page_content || '').trim();
      return {
        id: `${filename}-${pageNumber ?? 'na'}-${chunkIndex ?? idx}`,
        filename,
        pageNumber,
        chunkIndex,
        excerpt,
      };
    })
    .filter((c): c is RetrievedChunk => c !== null);
}

function mergeSources(existing: SourceRef[] = [], chunks: RetrievedChunk[] = []): SourceRef[] {
  const byFile = new Map<string, Set<number>>();
  for (const src of existing) {
    byFile.set(src.filename, new Set(src.pages));
  }
  for (const chunk of chunks) {
    if (!byFile.has(chunk.filename)) {
      byFile.set(chunk.filename, new Set());
    }
    if (chunk.pageNumber !== null) {
      byFile.get(chunk.filename)!.add(chunk.pageNumber);
    }
  }
  return Array.from(byFile.entries()).map(([filename, pages]) => ({
    filename,
    pages: Array.from(pages).sort((a, b) => a - b),
  }));
}

function mergeChunks(existing: RetrievedChunk[] = [], incoming: RetrievedChunk[] = []): RetrievedChunk[] {
  const seen = new Set(existing.map((c) => c.id));
  const merged = [...existing];
  for (const chunk of incoming) {
    if (!seen.has(chunk.id)) {
      seen.add(chunk.id);
      merged.push(chunk);
    }
  }
  return merged;
}

export const SearchWorkspace: React.FC<SearchWorkspaceProps> = ({
  health,
  documents,
  backendOffline,
  onRefreshStatus,
  onBackToLanding,
}) => {
  const [inputValue, setInputValue] = useState('');
  const [docSearch, setDocSearch] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<FileList | null>(null);
  const [activeChunk, setActiveChunk] = useState<RetrievedChunk | null>(null);

  const [isStreaming, setIsStreaming] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const sessionIdRef = useRef<string>(uuidv4());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  const filteredDocuments = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((d) => d.filename.toLowerCase().includes(q));
  }, [documents, docSearch]);

  const appendAssistantUpdate = (textDelta: string, incomingDocs: any[] = []) => {
    const parsedChunks = extractChunks(incomingDocs);
    if (parsedChunks.length > 0) {
      setActiveChunk((prev) => prev || parsedChunks[0]);
    }

    setMessages((prev) => {
      if (prev.length > 0 && !prev[prev.length - 1].isUser && !prev[prev.length - 1].isError) {
        const last = prev[prev.length - 1];
        const nextChunks = mergeChunks(last.chunks, parsedChunks);
        return [
          ...prev.slice(0, -1),
          {
            ...last,
            message: last.message + textDelta,
            chunks: nextChunks,
            sources: mergeSources(last.sources, parsedChunks),
          },
        ];
      }
      return [
        ...prev,
        {
          id: uuidv4(),
          message: textDelta,
          isUser: false,
          chunks: parsedChunks,
          sources: mergeSources([], parsedChunks),
        },
      ];
    });
  };

  const handleReceiveMessage = (data: string) => {
    try {
      const parsed = JSON.parse(data);
      if (parsed.answer?.content) {
        appendAssistantUpdate(parsed.answer.content);
      }
      if (Array.isArray(parsed.docs)) {
        appendAssistantUpdate('', parsed.docs);
      }
    } catch {
      // Ignore keepalive frames
    }
  };

  const handleSendMessage = async (rawMessage: string) => {
    const message = rawMessage.trim();
    if (!message || isStreaming) return;

    setInputValue('');
    setIsStreaming(true);
    setActiveChunk(null);
    setMessages((prev) => [...prev, { id: uuidv4(), message, isUser: true }]);

    try {
      await fetchEventSource(`${API_BASE_URL}/rag/stream`, {
        method: 'POST',
        openWhenHidden: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: { question: message },
          config: { configurable: { sessionId: sessionIdRef.current } },
        }),
        async onopen(response) {
          if (!response.ok) {
            let detail = `Server returned ${response.status} ${response.statusText}`;
            try {
              const errJson = await response.json();
              detail = errJson.detail || errJson.details || errJson.error || detail;
            } catch {
              // Keep HTTP status fallback
            }
            throw new Error(detail);
          }
        },
        onmessage(event) {
          if (event.event === 'data') {
            handleReceiveMessage(event.data);
          } else if (event.event === 'error') {
            let errMsg = 'Streaming error occurred.';
            try {
              const parsed = JSON.parse(event.data);
              errMsg = parsed.message || parsed.detail || errMsg;
            } catch {
              if (event.data) errMsg = event.data;
            }
            throw new Error(errMsg);
          }
        },
        onerror(err) {
          throw err;
        },
      });
    } catch (error: any) {
      const errText =
        error?.message ||
        'Could not get a response from CitePulse. Check that the backend is running and OPENAI_API_KEY is configured.';
      toast.error(errText);
      setMessages((prev) => [
        ...prev,
        { id: uuidv4(), message: `Error: ${errText}`, isUser: false, isError: true },
      ]);
    } finally {
      setIsStreaming(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSendMessage(inputValue);
    }
  };

  const handleUploadFiles = async () => {
    if (!selectedFiles || selectedFiles.length === 0) {
      toast.info('Please select one or more PDF files first.');
      return;
    }

    const formData = new FormData();
    Array.from(selectedFiles).forEach((file) => formData.append('files', file));

    setIsUploading(true);
    try {
      const response = await fetch(`${API_BASE_URL}/upload`, {
        method: 'POST',
        body: formData,
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || response.statusText);
      }
      toast.success(data.message || 'Files uploaded successfully.');
      setSelectedFiles(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await onRefreshStatus();
    } catch (error: any) {
      toast.error(`Upload failed: ${error?.message || 'Unknown error'}`);
    } finally {
      setIsUploading(false);
    }
  };

  const loadAndProcessPDFs = async () => {
    setIsProcessing(true);
    try {
      const response = await fetch(`${API_BASE_URL}/load-and-process-pdfs`, {
        method: 'POST',
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.details || data.error || response.statusText);
      }
      toast.success(data.output || data.message);
      await onRefreshStatus();
    } catch (error: any) {
      toast.error(`Indexing failed: ${error?.message || 'Unknown error'}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteDocument = async (filename: string) => {
    try {
      const response = await fetch(`${API_BASE_URL}/documents/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || response.statusText);
      }
      toast.success(`Removed ${filename}`);
      await onRefreshStatus();
    } catch (error: any) {
      toast.error(`Could not delete ${filename}: ${error?.message || 'Unknown error'}`);
    }
  };

  const handleNewChat = async () => {
    const oldSessionId = sessionIdRef.current;
    sessionIdRef.current = uuidv4();
    setMessages([]);
    setActiveChunk(null);
    try {
      await fetch(`${API_BASE_URL}/chat-history/${encodeURIComponent(oldSessionId)}`, {
        method: 'DELETE',
      });
    } catch {
      // Non-critical cleanup
    }
    toast.info('Started a fresh CitePulse session.');
  };

  const starterPrompts = [
    'Summarize the key points across all indexed PDFs with page citations.',
    'Compare the timelines and major events mentioned across the documents.',
    'List the key people or entities discussed and cite where each appears.',
  ];

  return (
    <div className="min-h-screen bg-light-surface-container-low text-light-on-surface font-body flex flex-col">
      {/* Top Sticky Workspace Header */}
      <header className="sticky top-0 z-40 bg-light-surface border-b border-light-outline-variant">
        <div className="max-w-7xl mx-auto px-page-margin py-gutter-md flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-md">
            <button
              type="button"
              onClick={onBackToLanding}
              className="flex items-center gap-gutter-sm group text-left"
            >
              <div className="w-9 h-9 rounded bg-light-secondary flex items-center justify-center relative overflow-hidden">
                <svg
                  className="w-5 h-5 text-pink-electric animate-orbit-cw"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                >
                  <circle cx="12" cy="12" r="8" strokeDasharray="14 6" />
                  <circle cx="12" cy="12" r="3" fill="currentColor" />
                </svg>
              </div>
              <span className="font-headline text-title-lg text-light-on-surface tracking-tight">
                CitePulse
              </span>
            </button>

            <span className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container font-mono text-label-sm">
              SEARCH SPACE
            </span>
          </div>

          <div className="flex items-center gap-gutter-sm">
            {health && !backendOffline ? (
              <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-dark-surface text-dark-on-surface font-mono text-label-sm">
                <span className="w-2 h-2 rounded-full bg-dark-tertiary" />
                {health.indexed_chunks.toLocaleString()} chunks · {health.pdf_count} PDFs
              </span>
            ) : (
              <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-light-secondary-container text-light-error font-mono text-label-sm">
                <span className="w-2 h-2 rounded-full bg-light-error" />
                BACKEND OFFLINE
              </span>
            )}

            <button
              type="button"
              onClick={onBackToLanding}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-label text-label-lg hover:border-light-primary hover:text-light-primary transition-colors duration-state-change"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                arrow_back
              </span>
              <span className="hidden sm:inline">Overview</span>
            </button>

            <button
              type="button"
              onClick={handleNewChat}
              disabled={isStreaming}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-label text-label-lg hover:border-light-primary hover:text-light-primary transition-colors duration-state-change disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                restart_alt
              </span>
              <span className="hidden sm:inline">New Session</span>
            </button>

            <button
              type="button"
              onClick={() => setShowHelp(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-light-secondary text-light-on-secondary font-label text-label-lg hover:bg-dark-surface-container-high transition-colors duration-state-change"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                help
              </span>
              <span className="hidden sm:inline">Help</span>
            </button>
          </div>
        </div>
      </header>

      {/* Status Alerts */}
      {backendOffline && (
        <div className="bg-light-secondary-container border-b border-light-primary px-page-margin py-2.5">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-sm text-light-on-secondary-container">
            <span className="flex items-center gap-2">
              <span className="material-symbols-outlined text-title-md text-light-primary" aria-hidden="true">
                warning
              </span>
              Cannot reach backend API at <code className="font-mono">{API_BASE_URL}</code>. Ensure
              FastAPI is running.
            </span>
            <button
              type="button"
              onClick={onRefreshStatus}
              className="px-3 py-1 rounded bg-light-primary text-light-on-primary font-mono text-label-sm"
            >
              RETRY
            </button>
          </div>
        </div>
      )}

      {!backendOffline && health && !health.openai_configured && (
        <div className="bg-light-secondary-container border-b border-light-primary px-page-margin py-2.5">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-sm text-light-on-secondary-container">
            <span className="flex items-center gap-2">
              <span className="material-symbols-outlined text-title-md text-light-primary" aria-hidden="true">
                key
              </span>
              <span>
                <strong className="font-semibold">OPENAI_API_KEY</strong> is not configured yet. Set
                your key in <code className="font-mono">rag-app/.env</code> to index PDFs and run
                queries.
              </span>
            </span>
            <button
              type="button"
              onClick={onRefreshStatus}
              className="px-3 py-1 rounded bg-light-primary text-light-on-primary font-mono text-label-sm"
            >
              RECHECK
            </button>
          </div>
        </div>
      )}

      {/* Main Search Space Grid */}
      <main className="flex-grow max-w-7xl w-full mx-auto px-page-margin py-gutter-lg grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left Sidebar: Corpus + Live Citation Evidence Inspector */}
        <aside className="lg:col-span-4 flex flex-col gap-gutter-lg">
          {/* Document Corpus & Upload Card */}
          <div className="rounded-xl bg-light-surface border border-light-outline-variant p-gutter-md flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-gutter-sm">
                <span className="material-symbols-outlined text-title-lg text-light-primary" aria-hidden="true">
                  folder_open
                </span>
                <h2 className="font-headline text-title-md text-light-on-surface">
                  PDF Corpus ({documents.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={onRefreshStatus}
                title="Refresh corpus status"
                className="p-1.5 rounded hover:bg-light-surface-container text-light-outline hover:text-light-primary transition-colors"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  refresh
                </span>
              </button>
            </div>

            {/* Filter PDFs */}
            <div className="relative">
              <span
                className="material-symbols-outlined text-title-md text-light-outline absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="text"
                value={docSearch}
                onChange={(e) => setDocSearch(e.target.value)}
                placeholder="Filter corpus PDFs..."
                className="w-full pl-9 pr-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-body-md text-light-on-surface placeholder:text-light-outline focus:outline-none focus:border-light-primary"
              />
            </div>

            {/* Upload & Index Actions */}
            <div className="flex flex-col gap-gutter-sm pt-gutter-xs border-t border-light-outline-variant">
              <input
                ref={fileInputRef}
                id="pdf-upload"
                multiple
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => setSelectedFiles(e.target.files)}
                className="block w-full text-label-sm text-light-outline cursor-pointer file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:font-mono file:text-label-sm file:bg-light-secondary file:text-light-on-secondary hover:file:bg-light-primary"
              />
              <div className="grid grid-cols-2 gap-gutter-sm">
                <button
                  type="button"
                  onClick={handleUploadFiles}
                  disabled={isUploading || !selectedFiles?.length}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-label text-label-lg hover:border-light-primary hover:text-light-primary transition-colors disabled:opacity-45"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    {isUploading ? 'progress_activity' : 'upload_file'}
                  </span>
                  <span>{isUploading ? 'Uploading' : 'Upload'}</span>
                </button>
                <button
                  type="button"
                  onClick={loadAndProcessPDFs}
                  disabled={isProcessing || documents.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container transition-colors disabled:opacity-45"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    {isProcessing ? 'progress_activity' : 'bolt'}
                  </span>
                  <span>{isProcessing ? 'Indexing...' : 'Index PDFs'}</span>
                </button>
              </div>
            </div>

            {/* PDF List */}
            <div className="space-y-2 max-h-[270px] overflow-y-auto pr-1">
              {filteredDocuments.length === 0 ? (
                <p className="font-mono text-label-sm text-light-outline text-center py-6 border border-dashed border-light-outline-variant rounded-md">
                  {documents.length === 0
                    ? 'No PDFs uploaded yet.'
                    : 'No PDFs match your filter.'}
                </p>
              ) : (
                filteredDocuments.map((doc) => (
                  <div
                    key={doc.filename}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-md border border-light-outline-variant bg-light-surface-container-low hover:border-light-primary transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <a
                        href={`${API_BASE_URL}${doc.url}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-label text-label-lg text-light-on-surface hover:text-light-primary truncate block"
                        title={doc.filename}
                      >
                        {doc.filename}
                      </a>
                      <div className="flex items-center gap-2 mt-0.5 font-mono text-label-sm text-light-outline">
                        <span>{formatBytes(doc.size_bytes)}</span>
                        <span>·</span>
                        <span
                          className={
                            doc.chunk_count > 0
                              ? 'text-light-tertiary font-medium'
                              : 'text-light-primary'
                          }
                        >
                          {doc.chunk_count > 0 ? `${doc.chunk_count} chunks` : 'Not indexed'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteDocument(doc.filename)}
                      title={`Delete ${doc.filename}`}
                      className="p-1.5 rounded text-light-outline hover:text-light-error hover:bg-light-secondary-container transition-colors shrink-0"
                    >
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                        delete
                      </span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Live Citation Evidence Inspector Card (Dark Surface) */}
          <div className="rounded-xl bg-dark-surface text-dark-on-surface border border-dark-primary p-gutter-md flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between gap-2 pb-gutter-xs border-b border-dark-outline-variant">
              <span className="font-mono text-label-sm text-dark-primary">
                LIVE CITATION INSPECTOR
              </span>
              {activeChunk && (
                <a
                  href={`${API_BASE_URL}/rag/static/${encodeURIComponent(activeChunk.filename)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-label-sm text-dark-tertiary hover:underline"
                >
                  OPEN PDF ↗
                </a>
              )}
            </div>

            {activeChunk ? (
              <>
                <div className="flex items-center justify-between gap-2 font-mono text-label-sm">
                  <span className="text-dark-on-surface truncate">
                    {activeChunk.filename}
                    {activeChunk.pageNumber !== null ? ` (PAGE ${activeChunk.pageNumber})` : ''}
                  </span>
                  {activeChunk.chunkIndex !== null && (
                    <span className="text-dark-primary shrink-0">
                      CHUNK #{activeChunk.chunkIndex}
                    </span>
                  )}
                </div>
                <p className="font-body text-body-md text-dark-on-surface bg-dark-surface-container rounded-md p-3 border border-dark-outline-variant max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                  {activeChunk.excerpt}
                </p>
              </>
            ) : (
              <p className="font-body text-body-md text-dark-outline py-2">
                Ask a question and click any citation pill (e.g.{' '}
                <span className="font-mono text-dark-primary">[1] file.pdf · p.4</span>) to inspect
                the exact pgvector chunk excerpt retrieved for the answer.
              </p>
            )}
          </div>
        </aside>

        {/* Right Column: Live Multi-PDF Search & Streaming Console */}
        <section className="lg:col-span-8 rounded-xl bg-dark-surface text-dark-on-surface border border-dark-outline-variant overflow-hidden flex flex-col min-h-[640px] max-h-[82vh]">
          {/* Console Header */}
          <div className="px-gutter-lg py-gutter-md border-b border-dark-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm bg-dark-surface-container-lowest">
            <div className="flex items-center gap-gutter-sm">
              <span className="w-2.5 h-2.5 rounded-full bg-pink-electric" />
              <span className="font-mono text-label-sm text-dark-on-surface">
                POST /rag/stream
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-gutter-sm">
              {documents.slice(0, 3).map((doc, idx) => (
                <span
                  key={doc.filename}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-dark-surface-container font-mono text-label-sm border ${
                    idx === 0 ? 'border-dark-primary text-dark-on-surface' : 'border-dark-outline-variant text-dark-outline'
                  }`}
                >
                  <span className="material-symbols-outlined text-label-lg text-dark-primary" aria-hidden="true">
                    picture_as_pdf
                  </span>
                  <span className="max-w-[130px] truncate">{doc.filename}</span>
                </span>
              ))}
              <span className="px-2.5 py-0.5 rounded-full bg-dark-secondary-container text-dark-on-secondary-container font-mono text-label-sm">
                MEMORY: ACTIVE
              </span>
            </div>
          </div>

          {/* Messages Viewport */}
          <div className="flex-1 overflow-y-auto p-gutter-lg space-y-4 bg-dark-surface-container-low">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4">
                <div className="w-14 h-14 rounded-full bg-dark-surface-container border-2 border-dark-primary flex items-center justify-center mb-4">
                  <span
                    className="material-symbols-outlined text-headline-md text-dark-primary"
                    aria-hidden="true"
                  >
                    hub
                  </span>
                </div>
                <h2 className="font-headline text-headline-md text-dark-on-surface">
                  Search across {documents.length} PDF{documents.length === 1 ? '' : 's'}
                </h2>
                <p className="font-body text-body-md text-dark-outline max-w-md mt-2">
                  Ask multi-document questions. CitePulse streams grounded answers from{' '}
                  <code className="font-mono text-dark-primary">pgvector</code> with clickable page
                  citations.
                </p>

                <div className="mt-6 flex flex-wrap justify-center gap-gutter-sm max-w-xl">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => handleSendMessage(prompt)}
                      className="text-left px-3.5 py-2 rounded border border-dark-outline-variant bg-dark-surface-container hover:border-dark-primary font-label text-label-lg text-dark-on-surface transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg, msgIdx) => {
                const isLastAssistant =
                  !msg.isUser && !msg.isError && msgIdx === messages.length - 1 && isStreaming;

                return (
                  <div
                    key={msg.id}
                    className={`rounded-lg border p-gutter-md flex flex-col gap-gutter-sm ${
                      msg.isUser
                        ? 'bg-dark-surface-container border-dark-outline-variant'
                        : msg.isError
                        ? 'bg-dark-surface-variant border-dark-error'
                        : 'bg-dark-surface border-dark-outline-variant'
                    }`}
                  >
                    <div className="flex items-start gap-gutter-sm">
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-label-sm shrink-0 mt-0.5 ${
                          msg.isUser
                            ? 'bg-dark-surface-container-high text-dark-primary'
                            : msg.isError
                            ? 'bg-dark-error text-dark-on-error'
                            : 'bg-dark-primary-container text-dark-on-primary-container'
                        }`}
                      >
                        {msg.isUser ? 'USER' : msg.isError ? 'ERR' : 'RAG'}
                      </span>

                      <div className="flex-1 min-w-0">
                        <p className="font-body text-body-md text-dark-on-surface whitespace-pre-wrap break-words leading-relaxed">
                          {msg.message}
                          {isLastAssistant && (
                            <span
                              className="inline-block w-2 h-4 bg-pink-electric align-middle ml-1 animate-cursor"
                              aria-hidden="true"
                            />
                          )}
                        </p>

                        {/* Clickable Citation Pills (linked to Live Citation Inspector + PDF) */}
                        {!msg.isUser &&
                          !msg.isError &&
                          msg.chunks &&
                          msg.chunks.length > 0 && (
                            <div className="mt-gutter-md pt-gutter-sm border-t border-dark-outline-variant flex flex-wrap items-center gap-gutter-sm">
                              <span className="font-mono text-label-sm text-dark-outline">
                                CITATIONS:
                              </span>
                              {msg.chunks.map((chunk, idx) => {
                                const isSelected = activeChunk?.id === chunk.id;
                                return (
                                  <button
                                    key={chunk.id}
                                    type="button"
                                    onClick={() => setActiveChunk(chunk)}
                                    className={
                                      isSelected
                                        ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-dark-primary text-dark-on-primary font-mono text-label-sm transition-transform duration-state-change hover:scale-105'
                                        : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-dark-surface-container text-dark-on-surface border border-dark-primary font-mono text-label-sm transition-transform duration-state-change hover:scale-105'
                                    }
                                  >
                                    <span>
                                      [{idx + 1}] {chunk.filename}
                                      {chunk.pageNumber !== null ? ` · p.${chunk.pageNumber}` : ''}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {isStreaming &&
              (messages.length === 0 || messages[messages.length - 1]?.isUser) && (
                <div className="rounded-lg border border-dark-primary bg-dark-surface p-gutter-md flex items-center gap-gutter-sm">
                  <span className="px-2 py-0.5 rounded bg-dark-primary-container font-mono text-label-sm text-dark-on-primary-container">
                    RAG
                  </span>
                  <span className="font-mono text-label-sm text-dark-outline">
                    Searching pgvector chunks and streaming response...
                  </span>
                  <span
                    className="inline-block w-2 h-4 bg-pink-electric animate-cursor"
                    aria-hidden="true"
                  />
                </div>
              )}

            <div ref={messagesEndRef} />
          </div>

          {/* Search Prompt Input Bar */}
          <div className="p-gutter-md border-t border-dark-outline-variant bg-dark-surface-container-lowest">
            <div className="flex gap-gutter-sm items-end">
              <textarea
                rows={2}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isStreaming}
                placeholder="Query your indexed PDFs... (Enter to stream, Shift+Enter for new line)"
                className="flex-1 rounded-md border border-dark-outline-variant bg-dark-surface-container px-gutter-md py-2.5 font-body text-body-md text-dark-on-surface placeholder:text-dark-outline focus:outline-none focus:border-dark-primary resize-none disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => handleSendMessage(inputValue)}
                disabled={isStreaming || !inputValue.trim()}
                className="h-[66px] px-gutter-lg rounded-md bg-dark-primary text-dark-on-primary font-label text-label-lg inline-flex items-center gap-1.5 hover:opacity-90 active:scale-95 transition-all disabled:opacity-40"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  {isStreaming ? 'progress_activity' : 'send'}
                </span>
                <span>{isStreaming ? 'Streaming' : 'Query'}</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="bg-dark-surface-container-lowest text-dark-outline border-t border-dark-outline-variant py-gutter-md">
        <div className="max-w-7xl mx-auto px-page-margin flex flex-col sm:flex-row items-center justify-between gap-2 font-mono text-label-sm">
          <span>© 2026 CitePulse · Made By Yug Patel</span>
          <div className="flex items-center gap-gutter-md">
            <a
              href="https://github.com/Yug-dev0"
              target="_blank"
              rel="noreferrer"
              className="text-dark-primary hover:underline"
            >
              github.com/Yug-dev0
            </a>
            <a href="mailto:yug.dev04@gmail.com" className="text-dark-on-surface hover:underline">
              yug.dev04@gmail.com
            </a>
          </div>
        </div>
      </footer>

      {/* Help Modal */}
      {showHelp && (
        <div className="fixed inset-0 z-50 bg-ink-black/70 flex items-center justify-center p-4">
          <div className="bg-light-surface text-light-on-surface rounded-xl max-w-lg w-full p-gutter-lg border border-light-outline-variant space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-title-lg">How to Use CitePulse Search Space</h3>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="p-1 rounded hover:bg-light-surface-container"
              >
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  close
                </span>
              </button>
            </div>
            <ol className="list-decimal list-inside space-y-2 text-body-md text-light-on-surface">
              <li>
                Ensure <code className="font-mono text-light-primary">OPENAI_API_KEY</code> is set
                in <code className="font-mono">rag-app/.env</code>.
              </li>
              <li>
                Upload <code>.pdf</code> files in the <strong>PDF Corpus</strong> panel and click{' '}
                <strong>Index PDFs</strong> to embed them into PostgreSQL <code>pgvector</code>.
              </li>
              <li>
                Ask questions in the dark <strong>Search Console</strong>. CitePulse streams answers
                token-by-token and attaches clickable citation pills.
              </li>
              <li>
                Click any citation pill to view the exact retrieved PDF chunk in the{' '}
                <strong>Live Citation Inspector</strong> and open the source PDF.
              </li>
            </ol>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="px-gutter-lg py-2 rounded bg-light-primary text-light-on-primary font-label text-label-lg"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
