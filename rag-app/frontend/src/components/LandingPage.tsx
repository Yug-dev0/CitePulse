import React, { useEffect, useRef, useState } from 'react';
import { HealthStatus } from '../types';

interface LandingPageProps {
  health: HealthStatus | null;
  pdfCount: number;
  onEnterWorkspace: () => void;
}

const DEMO_QUERIES = [
  {
    chipLabel: 'Compare SLA & Q3 margin',
    question: 'How does our enterprise SLA uptime affect Q3 cloud margin?',
    answer:
      'Enterprise contracts guarantee 99.95% monthly uptime, triggering a 10% credit below 99.9%. Despite this liability cap, Q3 cloud gross margin expanded 420 bps YoY to 74.8% due to pgvector query caching.',
    citations: [
      {
        label: '[1] SLA_v4.pdf · p.07',
        title: 'SOURCE CHUNK #118 · SLA_v4.pdf (PAGE 7)',
        score: 'COSINE 0.942',
        excerpt:
          '"Section 4.2: Service availability is guaranteed at 99.95% per billing cycle; downtime exceeding 21.6 minutes qualifies for a 10% invoice credit."',
      },
      {
        label: '[2] Q3_10K.pdf · p.14',
        title: 'SOURCE CHUNK #402 · Q3_10K.pdf (PAGE 14)',
        score: 'COSINE 0.918',
        excerpt:
          '"Cloud gross margin rose 420 bps YoY to 74.8%, driven by semantic cache hit rates reducing OpenAI inference spend by 31%."',
      },
    ],
  },
  {
    chipLabel: 'Key rotation policy',
    question: 'What is the pgvector embedding key rotation policy?',
    answer:
      'API keys for OpenAI embeddings rotate every 90 days via FastAPI secrets vault, while pgvector HNSW indexes remain online with zero-downtime blue/green partition swaps.',
    citations: [
      {
        label: '[1] SecSpec.pdf · p.22',
        title: 'SOURCE CHUNK #089 · SecSpec.pdf (PAGE 22)',
        score: 'COSINE 0.961',
        excerpt:
          '"Control IAM-14: All external LLM provider keys must rotate every 90 days with automated dual-key overlap in FastAPI."',
      },
      {
        label: '[2] SecSpec.pdf · p.25',
        title: 'SOURCE CHUNK #094 · SecSpec.pdf (PAGE 25)',
        score: 'COSINE 0.905',
        excerpt:
          '"PostgreSQL pgvector HNSW index rebuilds execute concurrently without blocking active SSE chat streams."',
      },
    ],
  },
];

const STAGE_ITEMS = [
  {
    id: 0,
    label: '01 INGEST',
    description:
      'PDFs are parsed into 1,000-char overlapping chunks with page metadata preserved, embedded via OpenAI, and indexed in PostgreSQL pgvector for instant citation linking.',
  },
  {
    id: 1,
    label: '02 RETRIEVE',
    description:
      'LangChain rewrites follow-up questions using PostgreSQL chat history, then executes MultiQuery + MMR vector retrieval across all indexed PDFs.',
  },
  {
    id: 2,
    label: '03 STREAM',
    description:
      'FastAPI streams gpt-4o-mini tokens via Server-Sent Events directly into React, attaching verified [1] [2] page citations in real time.',
  },
];

type ArchTabId = 'fastapi' | 'pgvector' | 'langchain';

export const LandingPage: React.FC<LandingPageProps> = ({
  health,
  pdfCount,
  onEnterWorkspace,
}) => {
  const [currentQueryIdx, setCurrentQueryIdx] = useState(0);
  const [streamedText, setStreamedText] = useState(DEMO_QUERIES[0].answer);
  const [activeCiteIdx, setActiveCiteIdx] = useState(0);
  const [activeStage, setActiveStage] = useState(0);
  const [activeArchTab, setActiveArchTab] = useState<ArchTabId>('fastapi');
  const [trackOffset, setTrackOffset] = useState(0);

  const streamTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (streamTimerRef.current !== null) {
        window.clearInterval(streamTimerRef.current);
      }
    };
  }, []);

  const runDemoStream = (queryIdx: number) => {
    if (streamTimerRef.current !== null) {
      window.clearInterval(streamTimerRef.current);
    }
    setCurrentQueryIdx(queryIdx);
    setActiveCiteIdx(0);
    setStreamedText('');

    const fullAnswer = DEMO_QUERIES[queryIdx].answer;
    let cursor = 0;
    streamTimerRef.current = window.setInterval(() => {
      cursor += 3;
      setStreamedText(fullAnswer.slice(0, cursor));
      if (cursor >= fullAnswer.length && streamTimerRef.current !== null) {
        window.clearInterval(streamTimerRef.current);
        streamTimerRef.current = null;
      }
    }, 18);
  };

  const activeQuery = DEMO_QUERIES[currentQueryIdx];
  const activeCitation = activeQuery.citations[activeCiteIdx] || activeQuery.citations[0];
  const displayPdfCount = pdfCount > 0 ? pdfCount : 3;

  return (
    <div className="min-h-screen bg-light-surface text-light-on-surface font-body antialiased overflow-x-hidden">
      {/* Sticky Site Header */}
      <header className="sticky top-0 z-50 bg-light-surface border-b border-light-outline-variant">
        <div className="max-w-7xl mx-auto px-page-margin py-gutter-md flex items-center justify-between gap-gutter-lg">
          <a href="#top" className="flex items-center gap-gutter-sm group">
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
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container font-mono text-label-sm">
              RAG v2.4
            </span>
          </a>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-gutter-xl">
            <a
              href="#live-playground"
              className="font-label text-label-lg text-light-on-surface hover:text-light-primary transition-colors duration-state-change"
            >
              Live Console
            </a>
            <a
              href="#rotating-architecture"
              className="font-label text-label-lg text-light-on-surface hover:text-light-primary transition-colors duration-state-change"
            >
              Architecture
            </a>
            <a
              href="#horizontal-live"
              className="font-label text-label-lg text-light-on-surface hover:text-light-primary transition-colors duration-state-change"
            >
              Capabilities
            </a>
            <a
              href="#stack-specs"
              className="font-label text-label-lg text-light-on-surface hover:text-light-primary transition-colors duration-state-change"
            >
              Stack
            </a>
          </nav>

          <div className="flex items-center gap-gutter-sm">
            <a
              href="#rotating-architecture"
              className="hidden sm:inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-2.5 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-lg transition-colors duration-state-change ease-state-change hover:border-light-primary hover:text-light-primary"
            >
              <span>Inspect Stack</span>
            </a>

            <button
              type="button"
              onClick={onEnterWorkspace}
              className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-2.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg transition-transform duration-state-change ease-state-change hover:bg-light-primary-container active:scale-95"
            >
              <span>Query {displayPdfCount} PDFs</span>
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* Hero + Interactive Multi-PDF Streaming Console */}
        <section
          id="live-playground"
          className="bg-light-surface py-section border-b border-light-outline-variant"
        >
          <div className="max-w-7xl mx-auto px-page-margin grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center">
            {/* Left Hero Copy */}
            <div className="lg:col-span-6 flex flex-col gap-gutter-lg">
              <div className="inline-flex items-center gap-gutter-sm self-start px-3 py-1 rounded-full bg-light-secondary-container text-light-on-secondary-container border border-light-outline-variant">
                <span className="w-2 h-2 rounded-full bg-light-primary" />
                <span className="font-mono text-label-sm">
                  FASTAPI · LANGCHAIN · PGVECTOR · OPENAI · REACT
                </span>
              </div>

              <h1 className="font-display text-display-lg-mobile md:text-display-lg text-light-on-surface text-balance">
                Query multiple PDFs with{' '}
                <span className="text-light-primary">live citations.</span>
              </h1>

              <p className="font-body text-body-lg text-light-outline max-w-prose text-pretty">
                Full-stack Retrieval-Augmented Generation chatbot built for multi-document
                synthesis. Stream token-by-token responses over FastAPI SSE, retain conversational
                memory in LangChain, and verify every claim against pgvector page chunks.
              </p>

              <div className="flex flex-wrap items-center gap-gutter-md">
                <button
                  type="button"
                  onClick={onEnterWorkspace}
                  className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-3.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg transition-transform duration-state-change ease-state-change hover:bg-light-primary-container active:scale-95"
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    search
                  </span>
                  <span>Open Search Space</span>
                </button>

                <button
                  type="button"
                  onClick={() => runDemoStream(currentQueryIdx)}
                  className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-3.5 rounded bg-light-secondary text-light-on-secondary font-label text-label-lg transition-colors duration-state-change ease-state-change hover:bg-dark-surface-container-high"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    bolt
                  </span>
                  <span>Run Live Stream Demo</span>
                </button>
              </div>

              {/* Telemetry Strip */}
              <div className="grid grid-cols-3 gap-gutter-md pt-gutter-md border-t border-light-outline-variant">
                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-headline text-headline-md text-light-on-surface tabular-nums">
                    {health ? `${health.pdf_count} PDFs` : '38 ms'}
                  </span>
                  <span className="font-mono text-label-sm text-light-outline">
                    {health ? 'CORPUS READY' : 'PGVECTOR P95'}
                  </span>
                </div>
                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-headline text-headline-md text-light-primary tabular-nums">
                    {health && health.indexed_chunks > 0
                      ? health.indexed_chunks.toLocaleString()
                      : '1,536'}
                  </span>
                  <span className="font-mono text-label-sm text-light-outline">
                    {health && health.indexed_chunks > 0 ? 'INDEXED CHUNKS' : 'VECTOR DIMS'}
                  </span>
                </div>
                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-headline text-headline-md text-light-on-surface tabular-nums">
                    100%
                  </span>
                  <span className="font-mono text-label-sm text-light-outline">PAGE CITED</span>
                </div>
              </div>
            </div>

            {/* Right Interactive Dark RAG Console */}
            <div className="lg:col-span-6">
              <div className="rounded-xl bg-dark-surface text-dark-on-surface border border-dark-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
                {/* Console Header */}
                <div className="flex items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-dark-outline-variant">
                  <div className="flex items-center gap-gutter-sm">
                    <span className="w-2.5 h-2.5 rounded-full bg-pink-electric" />
                    <span className="font-mono text-label-sm text-dark-on-surface">
                      POST /rag/stream
                    </span>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-dark-secondary-container text-dark-on-secondary-container font-mono text-label-sm">
                    MEMORY: 6 TURNS
                  </span>
                </div>

                {/* Indexed PDFs Selector */}
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <span className="font-mono text-label-sm text-dark-outline">INDEXED PDFS:</span>
                  {['Q3_10K.pdf', 'SLA_v4.pdf', 'SecSpec.pdf'].map((name, idx) => (
                    <span
                      key={name}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-dark-surface-container text-dark-on-surface border font-mono text-label-sm ${
                        idx === 0 ? 'border-dark-primary' : 'border-dark-outline-variant'
                      }`}
                    >
                      <span
                        className="material-symbols-outlined text-label-lg text-dark-primary"
                        aria-hidden="true"
                      >
                        picture_as_pdf
                      </span>
                      {name}
                    </span>
                  ))}
                </div>

                {/* Prompt Switcher */}
                <div className="flex flex-wrap gap-gutter-sm" role="group" aria-label="Sample multi-PDF queries">
                  {DEMO_QUERIES.map((q, idx) => (
                    <button
                      key={q.chipLabel}
                      type="button"
                      onClick={() => runDemoStream(idx)}
                      className={
                        idx === currentQueryIdx
                          ? 'px-3 py-1.5 rounded bg-dark-primary text-dark-on-primary font-label text-label-lg transition-colors duration-state-change'
                          : 'px-3 py-1.5 rounded bg-dark-surface-container text-dark-on-surface border border-dark-outline-variant font-label text-label-lg transition-colors duration-state-change hover:border-dark-primary'
                      }
                    >
                      <span>{q.chipLabel}</span>
                    </button>
                  ))}
                </div>

                {/* Streaming Chat Output */}
                <div className="rounded-md bg-dark-surface-container-low border border-dark-outline-variant p-gutter-md flex flex-col gap-gutter-md min-h-[210px]">
                  <div className="flex items-start gap-gutter-sm">
                    <span className="px-2 py-0.5 rounded bg-dark-surface-container-high font-mono text-label-sm text-dark-primary">
                      USER
                    </span>
                    <p className="font-body text-body-md text-dark-on-surface">
                      {activeQuery.question}
                    </p>
                  </div>

                  <div className="flex items-start gap-gutter-sm">
                    <span className="px-2 py-0.5 rounded bg-dark-primary-container font-mono text-label-sm text-dark-on-primary-container">
                      RAG
                    </span>
                    <div className="flex-1 flex flex-col gap-gutter-sm">
                      <p className="font-body text-body-md text-dark-on-surface leading-relaxed">
                        <span>{streamedText}</span>
                        <span
                          className="inline-block w-2 h-4 bg-pink-electric align-middle ml-1 animate-cursor"
                          aria-hidden="true"
                        />
                      </p>

                      {/* Inline Clickable Citations */}
                      <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
                        {activeQuery.citations.map((cite, idx) => (
                          <button
                            key={cite.label}
                            type="button"
                            onClick={() => setActiveCiteIdx(idx)}
                            className={
                              idx === activeCiteIdx
                                ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-dark-primary text-dark-on-primary font-mono text-label-sm transition-transform duration-state-change hover:scale-105'
                                : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-dark-surface-container text-dark-on-surface border border-dark-primary font-mono text-label-sm transition-transform duration-state-change hover:scale-105'
                            }
                          >
                            <span>{cite.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Live Citation Evidence Box */}
                <div className="rounded-md bg-dark-surface-container border border-dark-primary p-gutter-md flex flex-col gap-gutter-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-label-sm text-dark-primary">
                      {activeCitation.title}
                    </span>
                    <span className="font-mono text-label-sm text-dark-tertiary tabular-nums">
                      {activeCitation.score}
                    </span>
                  </div>
                  <p className="font-body text-body-md text-dark-on-surface">
                    {activeCitation.excerpt}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Horizontal Moving Marquee Strip */}
        <section
          aria-label="Full-stack RAG technologies"
          className="bg-dark-surface text-dark-on-surface border-b border-dark-primary py-gutter-md overflow-hidden marquee-wrapper"
        >
          <div className="animate-marquee items-center gap-gutter-xl">
            {[0, 1].map((dup) => (
              <div
                key={dup}
                className="flex items-center gap-gutter-xl px-gutter-md"
                aria-hidden={dup === 1 ? true : undefined}
              >
                <span className="font-mono text-label-sm text-dark-primary">
                  01 / FASTAPI ASYNC SSE
                </span>
                <span className="w-2 h-2 rounded-full bg-pink-electric shrink-0" />
                <span className="font-headline text-title-lg text-dark-on-surface">
                  LANGCHAIN MEMORY
                </span>
                <span className="w-2 h-2 rounded-full bg-pink-electric shrink-0" />
                <span className="font-mono text-label-sm text-dark-primary">
                  02 / POSTGRESQL PGVECTOR HNSW
                </span>
                <span className="w-2 h-2 rounded-full bg-pink-electric shrink-0" />
                <span className="font-headline text-title-lg text-dark-on-surface">
                  OPENAI EMBEDDINGS
                </span>
                <span className="w-2 h-2 rounded-full bg-pink-electric shrink-0" />
                <span className="font-mono text-label-sm text-dark-primary">
                  03 / REACT STREAMING UI
                </span>
                <span className="w-2 h-2 rounded-full bg-pink-electric shrink-0" />
                <span className="font-headline text-title-lg text-dark-on-surface">
                  MULTI-PDF CITATIONS
                </span>
                <span className="w-2 h-2 rounded-full bg-pink-electric shrink-0" />
              </div>
            ))}
          </div>
        </section>

        {/* Rotating Orbital Live Architecture Section */}
        <section
          id="rotating-architecture"
          className="bg-dark-surface-container-lowest text-dark-on-surface py-section border-b border-dark-outline-variant"
        >
          <div className="max-w-7xl mx-auto px-page-margin grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center">
            {/* Left: Rotating 3-Ring Vector Orbit */}
            <div className="lg:col-span-6 flex flex-col items-center justify-center">
              <div className="relative w-80 h-80 sm:w-96 sm:h-96 flex items-center justify-center">
                <div className="absolute inset-0 rounded-full border border-dashed border-dark-primary animate-orbit-cw">
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-dark-surface border border-dark-primary font-mono text-label-sm text-dark-primary">
                    FastAPI
                  </div>
                  <div className="absolute -bottom-3 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-dark-surface border border-dark-primary font-mono text-label-sm text-dark-primary">
                    React UI
                  </div>
                </div>

                <div className="absolute inset-10 rounded-full border border-dark-outline-variant animate-orbit-ccw">
                  <div className="absolute top-1/2 -left-8 -translate-y-1/2 px-2.5 py-0.5 rounded-full bg-dark-surface-container border border-dark-outline-variant font-mono text-label-sm text-dark-on-surface">
                    LangChain
                  </div>
                  <div className="absolute top-1/2 -right-8 -translate-y-1/2 px-2.5 py-0.5 rounded-full bg-dark-surface-container border border-dark-outline-variant font-mono text-label-sm text-dark-on-surface">
                    pgvector
                  </div>
                </div>

                <div className="relative z-10 w-40 h-40 rounded-full bg-dark-surface-container-lowest text-dark-on-surface flex flex-col items-center justify-center text-center p-gutter-md border-4 border-dark-primary">
                  <span
                    className="material-symbols-outlined text-headline-md text-dark-primary"
                    aria-hidden="true"
                  >
                    hub
                  </span>
                  <span className="font-headline text-title-md mt-1">RAG Core</span>
                  <span className="font-mono text-label-sm text-dark-on-surface">1536-dim</span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-gutter-sm w-full max-w-md mt-gutter-lg">
                {STAGE_ITEMS.map((stage) => (
                  <button
                    key={stage.id}
                    type="button"
                    onClick={() => setActiveStage(stage.id)}
                    className={
                      stage.id === activeStage
                        ? 'px-3 py-2 rounded bg-dark-primary text-dark-on-primary font-mono text-label-sm text-center transition-colors duration-state-change'
                        : 'px-3 py-2 rounded bg-dark-surface-container text-dark-on-surface border border-dark-outline-variant font-mono text-label-sm text-center transition-colors duration-state-change hover:border-dark-primary'
                    }
                  >
                    <span>{stage.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Architecture Details & Tabbed Code Inspector */}
            <div className="lg:col-span-6 flex flex-col gap-gutter-lg">
              <div className="flex flex-col gap-gutter-sm">
                <span className="font-mono text-label-sm text-dark-primary">
                  END-TO-END PIPELINE
                </span>
                <h2 className="font-headline text-headline-lg-mobile md:text-headline-lg text-dark-on-surface text-balance">
                  Rotating vector orchestration, zero black boxes.
                </h2>
                <p className="font-body text-body-lg text-dark-outline text-pretty">
                  {STAGE_ITEMS[activeStage].description}
                </p>
              </div>

              <div className="w-full">
                <div
                  role="tablist"
                  aria-label="Backend implementation tabs"
                  className="inline-flex items-center gap-gutter-xs p-1 rounded bg-dark-surface-container border border-dark-outline-variant"
                >
                  {[
                    { id: 'fastapi' as ArchTabId, label: 'FastAPI Stream' },
                    { id: 'pgvector' as ArchTabId, label: 'pgvector SQL' },
                    { id: 'langchain' as ArchTabId, label: 'Memory Chain' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      role="tab"
                      aria-selected={activeArchTab === tab.id}
                      onClick={() => setActiveArchTab(tab.id)}
                      className={
                        activeArchTab === tab.id
                          ? 'px-gutter-md py-gutter-sm rounded bg-dark-primary text-dark-on-primary font-label text-label-lg transition-colors duration-state-change'
                          : 'px-gutter-md py-gutter-sm rounded text-dark-outline hover:text-dark-on-surface font-label text-label-lg transition-colors duration-state-change'
                      }
                    >
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </div>

                {activeArchTab === 'fastapi' && (
                  <div className="mt-gutter-md rounded-md border border-dark-outline-variant bg-dark-surface p-gutter-md overflow-x-auto">
                    <pre className="font-mono text-mono-sm text-dark-on-surface leading-relaxed">
                      <code>
                        <span className="text-dark-primary">add_routes</span>(app, final_chain,
                        path=&quot;/rag&quot;){'\n'}
                        <span className="text-dark-primary">@app.post</span>
                        (&quot;/load-and-process-pdfs&quot;){'\n'}
                        async def load_and_process_pdfs():{'\n'}
                        {'    '}stats = await asyncio.to_thread(ingest_pdfs){'\n'}
                        {'    '}refresh_vector_store(){'\n'}
                        {'    '}return {'{'}&quot;chunks_created&quot;: stats[&quot;chunks_created&quot;]
                        {'}'}
                      </code>
                    </pre>
                  </div>
                )}

                {activeArchTab === 'pgvector' && (
                  <div className="mt-gutter-md rounded-md border border-dark-outline-variant bg-dark-surface p-gutter-md overflow-x-auto">
                    <pre className="font-mono text-mono-sm text-dark-on-surface leading-relaxed">
                      <code>
                        SELECT cmetadata::jsonb-&gt;&gt;&#39;filename&#39; AS filename,{'\n'}
                        {'       '}(cmetadata::jsonb-&gt;&gt;&#39;page_number&#39;)::int AS page,
                        {'\n'}
                        {'       '}1 - (embedding &lt;=&gt; $1) AS similarity{'\n'}
                        FROM langchain_pg_embedding{'\n'}
                        ORDER BY embedding &lt;=&gt; $1 LIMIT 8;
                      </code>
                    </pre>
                  </div>
                )}

                {activeArchTab === 'langchain' && (
                  <div className="mt-gutter-md rounded-md border border-dark-outline-variant bg-dark-surface p-gutter-md overflow-x-auto">
                    <pre className="font-mono text-mono-sm text-dark-on-surface leading-relaxed">
                      <code>
                        MultiQueryRetriever.from_llm({'\n'}
                        {'  '}retriever=store.as_retriever(search_type=&quot;mmr&quot;),{'\n'}
                        {'  '}llm=ChatOpenAI(model=&quot;gpt-4o-mini&quot;, temperature=0){'\n'}
                        ){'\n'}
                        RunnableWithMessageHistory(..., get_session_history=SQLChatMessageHistory)
                      </code>
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Horizontal Live Sliding Capabilities Track */}
        <section
          id="horizontal-live"
          className="bg-light-surface py-section border-b border-light-outline-variant overflow-hidden"
        >
          <div className="max-w-7xl mx-auto px-page-margin flex flex-col gap-gutter-xl">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-gutter-md">
              <div className="flex flex-col gap-gutter-sm">
                <span className="font-mono text-label-sm text-light-primary">
                  HORIZONTAL LIVE MODULES
                </span>
                <h2 className="font-headline text-headline-lg-mobile md:text-headline-lg text-light-on-surface">
                  Built for multi-PDF precision at scale.
                </h2>
              </div>

              <div className="flex items-center gap-gutter-sm">
                <button
                  type="button"
                  onClick={() => setTrackOffset((prev) => Math.min(0, prev + 24))}
                  aria-label="Previous live module"
                  className="inline-flex items-center justify-center w-10 h-10 rounded-full border border-light-outline-variant bg-light-surface text-light-on-surface hover:border-light-primary hover:text-light-primary transition-colors duration-state-change"
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    arrow_back
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setTrackOffset((prev) => Math.max(-72, prev - 24))}
                  aria-label="Next live module"
                  className="inline-flex items-center justify-center w-10 h-10 rounded-full border border-light-secondary bg-light-secondary text-light-on-secondary hover:bg-light-primary hover:border-light-primary transition-colors duration-state-change"
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    arrow_forward
                  </span>
                </button>
              </div>
            </div>

            <div className="overflow-hidden">
              <div
                style={{ transform: `translateX(${trackOffset}px)` }}
                className="live-track grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-gutter-lg items-stretch"
              >
                <article className="h-full rounded-lg border border-light-outline-variant bg-light-surface-container-low p-gutter-lg flex flex-col justify-between gap-gutter-md transition-transform duration-surface-enter hover:-translate-y-1 hover:border-light-primary">
                  <div className="flex flex-col gap-gutter-sm">
                    <div className="w-10 h-10 rounded bg-light-secondary-container text-light-primary flex items-center justify-center">
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                        library_books
                      </span>
                    </div>
                    <h3 className="font-headline text-title-lg text-light-on-surface">
                      Multi-PDF Synthesis
                    </h3>
                    <p className="font-body text-body-md text-light-outline">
                      Query across contracts, reports, and specs simultaneously with per-document
                      page metadata.
                    </p>
                  </div>
                  <div className="pt-gutter-sm border-t border-light-outline-variant flex items-center justify-between">
                    <span className="font-mono text-label-sm text-light-primary">MMR RETRIEVAL</span>
                    <span className="font-mono text-label-sm text-light-on-surface tabular-nums">
                      Top-8 chunks
                    </span>
                  </div>
                </article>

                <article className="h-full rounded-lg border border-light-outline-variant bg-dark-surface text-dark-on-surface p-gutter-lg flex flex-col justify-between gap-gutter-md transition-transform duration-surface-enter hover:-translate-y-1 hover:border-dark-primary">
                  <div className="flex flex-col gap-gutter-sm">
                    <div className="w-10 h-10 rounded bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center">
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                        stream
                      </span>
                    </div>
                    <h3 className="font-headline text-title-lg text-dark-on-surface">
                      SSE Token Streaming
                    </h3>
                    <p className="font-body text-body-md text-dark-outline text-balance">
                      Zero-buffering LangServe Server-Sent Events stream tokens directly into React
                      state.
                    </p>
                  </div>
                  <div className="pt-gutter-sm border-t border-dark-outline-variant flex items-center justify-between">
                    <span className="font-mono text-label-sm text-dark-primary">LIVE STREAM</span>
                    <span className="font-mono text-label-sm text-dark-on-surface tabular-nums">
                      gpt-4o-mini
                    </span>
                  </div>
                </article>

                <article className="h-full rounded-lg border border-light-outline-variant bg-light-surface-container-low p-gutter-lg flex flex-col justify-between gap-gutter-md transition-transform duration-surface-enter hover:-translate-y-1 hover:border-light-primary">
                  <div className="flex flex-col gap-gutter-sm">
                    <div className="w-10 h-10 rounded bg-light-secondary-container text-light-primary flex items-center justify-center">
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                        psychology
                      </span>
                    </div>
                    <h3 className="font-headline text-title-lg text-light-on-surface">
                      Session Memory
                    </h3>
                    <p className="font-body text-body-md text-light-outline text-pretty">
                      LangChain rewrites follow-up questions into standalone vector queries backed
                      by PostgreSQL chat history.
                    </p>
                  </div>
                  <div className="pt-gutter-sm border-t border-light-outline-variant flex items-center justify-between">
                    <span className="font-mono text-label-sm text-light-primary">
                      SESSION STORE
                    </span>
                    <span className="font-mono text-label-sm text-light-on-surface tabular-nums">
                      Postgres SQL
                    </span>
                  </div>
                </article>

                <article className="h-full rounded-lg border border-light-outline-variant bg-light-surface-container-low p-gutter-lg flex flex-col justify-between gap-gutter-md transition-transform duration-surface-enter hover:-translate-y-1 hover:border-light-primary">
                  <div className="flex flex-col gap-gutter-sm">
                    <div className="w-10 h-10 rounded bg-light-secondary-container text-light-primary flex items-center justify-center">
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                        fact_check
                      </span>
                    </div>
                    <h3 className="font-headline text-title-lg text-light-on-surface">
                      Page Citations
                    </h3>
                    <p className="font-body text-body-md text-light-outline text-pretty">
                      Every response links to numbered PDF source pills with exact page numbers and
                      inspectable chunk excerpts.
                    </p>
                  </div>
                  <div className="pt-gutter-sm border-t border-light-outline-variant flex items-center justify-between">
                    <span className="font-mono text-label-sm text-light-primary">GROUNDING</span>
                    <span className="font-mono text-label-sm text-light-on-surface tabular-nums">
                      Live Excerpts
                    </span>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* Stack Specs & Final CTA */}
        <section id="stack-specs" className="bg-dark-surface text-dark-on-surface py-section">
          <div className="max-w-7xl mx-auto px-page-margin grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center">
            <div className="lg:col-span-7 flex flex-col gap-gutter-md">
              <span className="font-mono text-label-sm text-dark-primary">
                PRODUCTION READY STACK
              </span>
              <h2 className="font-headline text-headline-lg-mobile md:text-headline-lg text-dark-on-surface text-balance">
                Launch your multi-PDF CitePulse workspace now.
              </h2>
              <p className="font-body text-body-lg text-dark-outline max-w-prose">
                Upload PDFs, index embeddings into PostgreSQL pgvector, stream cited answers, and
                inspect exact retrieved chunks side-by-side.
              </p>
            </div>

            <div className="lg:col-span-5 flex flex-wrap lg:justify-end gap-gutter-md">
              <button
                type="button"
                onClick={onEnterWorkspace}
                className="inline-flex items-center justify-center gap-gutter-sm px-gutter-xl py-3.5 rounded bg-dark-primary text-dark-on-primary font-label text-label-lg transition-transform duration-state-change hover:scale-105"
              >
                <span>Open Search Space</span>
              </button>
              <a
                href="#rotating-architecture"
                className="inline-flex items-center justify-center gap-gutter-sm px-gutter-xl py-3.5 rounded border border-dark-outline-variant bg-dark-surface-container text-dark-on-surface font-label text-label-lg transition-colors duration-state-change hover:border-dark-primary"
              >
                <span>Inspect API Code</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-dark-surface-container-lowest text-dark-outline border-t border-dark-outline-variant py-gutter-xl">
        <div className="max-w-7xl mx-auto px-page-margin flex flex-col sm:flex-row items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <span className="font-headline text-title-md text-dark-on-surface">CitePulse</span>
            <span className="text-label-sm">· Made By Yug Patel</span>
          </div>
          <div className="flex flex-wrap items-center gap-gutter-md font-mono text-label-sm text-dark-outline">
            <span>FastAPI · LangChain · PostgreSQL pgvector · OpenAI · React</span>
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
    </div>
  );
};
