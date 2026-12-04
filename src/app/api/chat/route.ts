import { CHAT_MODELS, embedTexts, friendlyError, getGemini, isRetryable, withRetry } from "@/lib/gemini";
import { documents, topK, type Source } from "@/lib/rag";

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

interface ChatRequest {
  docId: string;
  question: string;
  history?: ChatTurn[];
}

const SYSTEM_PROMPT = `You are FinSight AI, an assistant that answers questions about a financial document.
Rules:
- Answer ONLY from the numbered sources provided. If the answer is not in them, say you could not find it in the document.
- Cite sources inline with their number in square brackets, e.g. "Revenue grew 12% [2]."
- Quote figures exactly as written, with units and currency.
- Be concise: short paragraphs or bullet points. Use a small markdown table when comparing numbers.`;

function buildContext(sources: Source[]): string {
  return sources.map((s) => `[${s.n}] (page ${s.page})\n${s.text}`).join("\n\n");
}

export async function POST(request: Request) {
  let body: ChatRequest;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const doc = documents.get(body.docId);
  if (!doc) {
    return Response.json(
      { error: "Document not found. The server may have restarted — please upload it again." },
      { status: 404 }
    );
  }
  const question = body.question?.trim();
  if (!question) {
    return Response.json({ error: "Please type a question." }, { status: 400 });
  }

  try {
    const [queryVector] = await embedTexts([question], "RETRIEVAL_QUERY");
    const sources = topK(doc.chunks, queryVector, 5);

    // Keep the last few turns so follow-up questions ("and in 2023?") work.
    const history = (body.history ?? []).slice(-6).map((t) => ({
      role: t.role === "assistant" ? "model" : "user",
      parts: [{ text: t.content }],
    }));

    const contents = [
      ...history,
      {
        role: "user",
        parts: [
          {
            text: `Document: ${doc.name}\n\nSources:\n${buildContext(sources)}\n\nQuestion: ${question}`,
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

    // Sources travel in a header so the UI can show citations before the text finishes.
    const sourcesHeader = Buffer.from(
      JSON.stringify(sources.map(({ n, page, text, score }) => ({ n, page, text: text.slice(0, 400), score })))
    ).toString("base64");

    return new Response(body$, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Sources": sourcesHeader,
      },
    });
  } catch (err) {
    console.error("Chat failed:", err);
    return Response.json({ error: friendlyError(err) }, { status: isRetryable(err) ? 503 : 500 });
  }
}
