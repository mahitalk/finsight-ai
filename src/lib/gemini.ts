import { GoogleGenAI } from "@google/genai";

// Flash-Lite is fast and rarely overloaded on the free tier; the bigger model is only a fallback.
export const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL ?? "gemini-3.5-flash-lite";
export const EMBED_MODEL = process.env.GEMINI_EMBED_MODEL ?? "gemini-embedding-001";

/** Tried in order when a model is busy. */
export const CHAT_MODELS = [CHAT_MODEL, "gemini-3.1-flash-lite", "gemini-3.8-flash"].filter(
  (m, i, all) => all.indexOf(m) === i
);

/** True for errors worth retrying: overloaded (503), rate-limited (429) or a server hiccup (500). */
export function isRetryable(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /\b(429|500|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|high demand|overloaded|aborted|timed? ?out/i.test(
    text
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs fn, retrying temporary Gemini errors once more after a short wait (on top of the SDK's own retry). */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts - 1 || !isRetryable(err)) throw err;
      await sleep(500 * 2 ** i);
    }
  }
}

/** Turns raw API errors into a message a user can act on. */
export function friendlyError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (/GEMINI_API_KEY is missing/.test(text)) return text;
  if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED/i.test(text))
    return "Your Gemini API key was rejected. Check GEMINI_API_KEY in .env.local and restart the server.";
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(text))
    return "Gemini's free-tier limit was reached. Wait a minute and try again.";
  if (isRetryable(text)) return "Gemini is busy right now. Please try again in a few seconds.";
  return "Something went wrong while talking to Gemini. Please try again.";
}

let client: GoogleGenAI | null = null;

export function getGemini(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is missing. Add it to .env.local (see README) and restart the dev server."
    );
  }
  // The SDK retries on its own; keep it short so a busy model fails fast and we can switch models.
  client ??= new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 25_000,
      retryOptions: { attempts: 1 },
    },
  });
  return client;
}

type TaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

/** Embeds many texts, in batches the API accepts. */
export async function embedTexts(texts: string[], taskType: TaskType): Promise<number[][]> {
  const ai = getGemini();
  const batchSize = 100;
  const vectors: number[][] = [];

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const res = await withRetry(() =>
      ai.models.embedContent({
        model: EMBED_MODEL,
        contents: batch,
        config: { taskType, outputDimensionality: 768 },
      })
    );
    const embeddings = res.embeddings ?? [];
    if (embeddings.length !== batch.length) {
      throw new Error(`Expected ${batch.length} embeddings, got ${embeddings.length}`);
    }
    for (const e of embeddings) vectors.push(e.values ?? []);
  }
  return vectors;
}
