"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { topK, type IndexedChunk, type Source } from "@/lib/rag";
import { unpackVector } from "@/lib/vectors";

/** The indexed document lives in the browser, so any server instance can answer. */
interface UploadedDoc {
  name: string;
  totalPages: number;
  chunks: IndexedChunk[];
}

interface UploadResponse {
  name: string;
  totalPages: number;
  chunks: { page: number; text: string; embedding: string }[];
}

interface Message {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  error?: boolean;
}

const SUGGESTIONS = [
  "Summarise this document in 5 bullet points",
  "What was the total revenue and net profit?",
  "What are the main risks mentioned?",
  "Compare this year's figures with last year in a table",
];

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
  return data as T;
}

/** Turns "[2]" or "[1, 2]" in the answer into markdown links the renderer can make clickable. */
function linkCitations(text: string): string {
  return text.replace(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?!\()/g, (_, list: string) =>
    list
      .split(",")
      .map((n) => n.trim())
      .map((n) => `[${n}](#cite-${n})`)
      .join("")
  );
}

export default function Home() {
  const [doc, setDoc] = useState<UploadedDoc | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [viewerPage, setViewerPage] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  async function handleFile(file: File) {
    setUploadError(null);
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setUploadError("Please choose a PDF file.");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed.");
      const uploaded = data as UploadResponse;
      setDoc({
        name: uploaded.name,
        totalPages: uploaded.totalPages,
        chunks: uploaded.chunks.map((c) => ({ page: c.page, text: c.text, vector: unpackVector(c.embedding) })),
      });
      setPdfUrl(URL.createObjectURL(file));
      setViewerPage(1);
      setMessages([]);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function ask(question: string) {
    if (!doc || !question.trim() || streaming) return;
    const history = messages
      .filter((m) => !m.error)
      .map(({ role, content }) => ({ role, content }));

    setMessages((prev) => [
      ...prev,
      { role: "user", content: question },
      { role: "assistant", content: "" },
    ]);
    setInput("");
    setStreaming(true);

    const updateLast = (fn: (m: Message) => Message) =>
      setMessages((prev) => [...prev.slice(0, -1), fn(prev[prev.length - 1])]);

    try {
      // 1. Embed the question, then pick the most relevant chunks here in the browser.
      const { embedding } = await postJson<{ embedding: string }>("/api/embed", { text: question });
      const sources = topK(doc.chunks, unpackVector(embedding), 5);
      updateLast((m) => ({ ...m, sources }));

      // 2. Ask Gemini to answer from those chunks, streaming the reply.
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docName: doc.name,
          question,
          history,
          sources: sources.map(({ n, page, text }) => ({ n, page, text })),
        }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Something went wrong.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        updateLast((m) => ({ ...m, content: m.content + text }));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong.";
      updateLast((m) => ({ ...m, content: message, error: true }));
    } finally {
      setStreaming(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    ask(input);
  }

  function openSource(sources: Source[] | undefined, n: number) {
    const s = sources?.find((x) => x.n === n);
    if (s) setViewerPage(s.page);
  }

  // ---------- Upload screen ----------
  if (!doc) {
    return (
      <main className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-xl text-center">
          <h1 className="text-3xl font-semibold tracking-tight">FinSight AI</h1>
          <p className="mt-2 text-gray-600">
            Upload an annual report, bank statement or any financial PDF and ask questions in
            plain English. Every answer cites the page it came from.
          </p>

          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => e.key === "Enter" && fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files[0];
              if (f) handleFile(f);
            }}
            className={`mt-8 cursor-pointer rounded-xl border-2 border-dashed p-10 transition ${
              dragOver ? "border-blue-500 bg-blue-50" : "border-gray-300 bg-white hover:border-blue-400"
            }`}
          >
            {uploading ? (
              <div className="flex flex-col items-center gap-3">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
                <p className="text-gray-700">Reading and indexing your PDF…</p>
              </div>
            ) : (
              <>
                <p className="text-lg font-medium">Drop a PDF here or click to choose</p>
                <p className="mt-1 text-sm text-gray-500">Text-based PDFs up to 4 MB</p>
              </>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = "";
              }}
            />
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={async () => {
              const res = await fetch("/sample-annual-report.pdf");
              const blob = await res.blob();
              handleFile(new File([blob], "sample-annual-report.pdf", { type: "application/pdf" }));
            }}
            className="mt-4 text-sm text-blue-600 underline disabled:opacity-50"
          >
            No PDF handy? Try the sample annual report
          </button>
          {uploadError && (
            <p role="alert" className="mt-4 text-sm text-red-600">
              {uploadError}
            </p>
          )}
        </div>
      </main>
    );
  }

  // ---------- Chat screen ----------
  return (
    <main className="flex h-screen flex-col lg:flex-row">
      {/* PDF viewer */}
      <section className="hidden h-full flex-1 flex-col border-r border-gray-200 bg-white lg:flex">
        <header className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-medium">{doc.name}</p>
            <p className="text-xs text-gray-500">
              {doc.totalPages} pages · {doc.chunks.length} chunks indexed · showing page {viewerPage}
            </p>
          </div>
          <button
            onClick={() => {
              setDoc(null);
              setPdfUrl(null);
              setMessages([]);
            }}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50"
          >
            New PDF
          </button>
        </header>
        {pdfUrl && (
          <iframe
            key={viewerPage}
            title="PDF viewer"
            src={`${pdfUrl}#page=${viewerPage}`}
            className="flex-1"
          />
        )}
      </section>

      {/* Chat */}
      <section className="flex h-full flex-1 flex-col">
        <header className="border-b border-gray-200 bg-white px-4 py-3">
          <h1 className="font-semibold">FinSight AI</h1>
          <p className="text-xs text-gray-500 lg:hidden">{doc.name}</p>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {messages.length === 0 && (
            <div className="mx-auto max-w-md pt-8 text-center">
              <p className="text-gray-600">Ask anything about this document. Try:</p>
              <div className="mt-4 flex flex-col gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => ask(s)}
                    className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-left text-sm hover:border-blue-400"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl bg-blue-600 px-4 py-2 text-white">{m.content}</div>
              </div>
            ) : (
              <div key={i} className="flex justify-start">
                <div
                  className={`max-w-[90%] rounded-2xl border px-4 py-3 ${
                    m.error ? "border-red-200 bg-red-50 text-red-700" : "border-gray-200 bg-white"
                  }`}
                >
                  {m.content ? (
                    <div className="answer text-[15px] leading-relaxed">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: ({ href, children }) => {
                            const match = href?.match(/^#cite-(\d+)$/);
                            if (match) {
                              const n = Number(match[1]);
                              const page = m.sources?.find((s) => s.n === n)?.page;
                              return (
                                <button
                                  onClick={() => openSource(m.sources, n)}
                                  title={page ? `Open page ${page}` : undefined}
                                  className="mx-0.5 rounded bg-blue-100 px-1.5 text-xs font-medium text-blue-700 hover:bg-blue-200"
                                >
                                  {n}
                                </button>
                              );
                            }
                            return (
                              <a href={href} target="_blank" rel="noreferrer" className="text-blue-600 underline">
                                {children}
                              </a>
                            );
                          },
                        }}
                      >
                        {linkCitations(m.content)}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <span className="inline-flex gap-1" aria-label="Thinking">
                      <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400" />
                      <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:150ms]" />
                      <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:300ms]" />
                    </span>
                  )}

                  {m.sources && m.sources.length > 0 && m.content && !m.error && (
                    <details className="mt-3 border-t border-gray-100 pt-2 text-sm">
                      <summary className="cursor-pointer text-gray-500">Sources</summary>
                      <ul className="mt-2 space-y-2">
                        {m.sources.map((s) => (
                          <li key={s.n}>
                            <button
                              onClick={() => setViewerPage(s.page)}
                              className="text-left hover:text-blue-700"
                            >
                              <span className="font-medium">
                                [{s.n}] Page {s.page}
                              </span>
                              <span className="block text-xs text-gray-500">{s.text.slice(0, 180)}…</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              </div>
            )
          )}
          <div ref={bottomRef} />
        </div>

        <form onSubmit={onSubmit} className="flex gap-2 border-t border-gray-200 bg-white p-3">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a question about the document…"
            className="flex-1 rounded-lg border border-gray-300 px-3 py-2 outline-none focus:border-blue-500"
            disabled={streaming}
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white disabled:opacity-50"
          >
            {streaming ? "…" : "Ask"}
          </button>
        </form>
      </section>
    </main>
  );
}
