import { CHAT_MODELS, friendlyError, getGemini, isRetryable, withRetry } from "@/lib/gemini";

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

interface SourceText {
  n: number;
  page: number;
  text: string;
}

interface ChatRequest {
  docName?: string;
  question: string;
  history?: ChatTurn[];
  /** The chunks the browser picked for this question (see topK in lib/rag.ts). */
  sources: SourceText[];
}

const MAX_SOURCES = 8;
const MAX_SOURCE_CHARS = 3000;

function validSources(value: unknown): value is SourceText[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_SOURCES &&
    value.every(
      (s) =>
        s &&
        Number.isInteger(s.n) &&
        Number.isInteger(s.page) &&
        typeof s.text === "string" &&
        s.text.length <= MAX_SOURCE_CHARS
    )
  );
}

const SYSTEM_PROMPT = `You are FinSight AI, an assistant that answers questions about a financial document.
Rules:
- Answer ONLY from the numbered sources provided. If the answer is not in them, say you could not find it in the document.
- Cite sources inline with their number in square brackets, e.g. "Revenue grew 12% [2]."
- Quote figures exactly as written, with units and currency.
- Be concise: short paragraphs or bullet points. Use a small markdown table when comparing numbers.`;

function buildContext(sources: SourceText[]): string {
  return sources.map((s) => `[${s.n}] (page ${s.page})\n${s.text}`).join("\n\n");
}

export async function POST(request: Request) {
  let body: ChatRequest;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) {
    return Response.json({ error: "Please type a question." }, { status: 400 });
  }
  if (question.length > 2000) {
    return Response.json({ error: "Question is too long (max 2,000 characters)." }, { status: 400 });
  }
  if (!validSources(body.sources)) {
    return Response.json({ error: "Invalid sources." }, { status: 400 });
  }
  const sources = body.sources;
  const docName = String(body.docName ?? "document").slice(0, 200);

  try {
    // Keep the last few turns so follow-up questions ("and in 2023?") work.
    const history = (Array.isArray(body.history) ? body.history : []).slice(-6).map((t) => ({
      role: t.role === "assistant" ? "model" : "user",
      parts: [{ text: String(t.content).slice(0, 8000) }],
    }));

    const contents = [
      ...history,
      {
        role: "user",
        parts: [
          {
            text: `Document: ${docName}\n\nSources:\n${buildContext(sources)}\n\nQuestion: ${question}`,
          },
        ],
      },
    ];

    // Start the stream and read its first piece, so a busy model fails here
    // (where we can retry or switch model) rather than halfway through the answer.
    const openStream = async (model: string) => {
      const s = await getGemini().models.generateContentStream({
        model,
        config: { systemInstruction: SYSTEM_PROMPT, temperature: 0.2 },
        contents,
      });
      const iterator = s[Symbol.asyncIterator]();
      const first = await iterator.next();
      return { iterator, first };
    };

    let opened: Awaited<ReturnType<typeof openStream>> | null = null;
    let lastError: unknown;
    for (const model of CHAT_MODELS) {
      try {
        opened = await withRetry(() => openStream(model), 1);
        break;
      } catch (err) {
        lastError = err;
        console.warn(`Model ${model} failed, trying the next one:`, err instanceof Error ? err.message : err);
        if (!isRetryable(err)) break;
      }
    }
    if (!opened) throw lastError;
    const { iterator, first } = opened;

    const encoder = new TextEncoder();
    const body$ = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          let step = first;
          while (!step.done) {
            if (step.value.text) controller.enqueue(encoder.encode(step.value.text));
            step = await iterator.next();
          }
        } catch (err) {
          console.error("Stream failed:", err);
          controller.enqueue(encoder.encode("\n\n_The answer was interrupted. Please try again._"));
        } finally {
          controller.close();
        }
      },
    });

    return new Response(body$, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  } catch (err) {
    console.error("Chat failed:", err);
    return Response.json({ error: friendlyError(err) }, { status: isRetryable(err) ? 503 : 500 });
  }
}
