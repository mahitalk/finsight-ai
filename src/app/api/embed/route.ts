import { embedTexts, friendlyError, isRetryable } from "@/lib/gemini";
import { packVector } from "@/lib/vectors";

/** Embeds a question so the browser can find the most relevant chunks. */
export async function POST(request: Request) {
  let text: unknown;
  try {
    ({ text } = await request.json());
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  if (typeof text !== "string" || !text.trim()) {
    return Response.json({ error: "Please type a question." }, { status: 400 });
  }
  if (text.length > 2000) {
    return Response.json({ error: "Question is too long (max 2,000 characters)." }, { status: 400 });
  }

  try {
    const [vector] = await embedTexts([text.trim()], "RETRIEVAL_QUERY");
    return Response.json({ embedding: packVector(vector) });
  } catch (err) {
    console.error("Embed failed:", err);
    return Response.json({ error: friendlyError(err) }, { status: isRetryable(err) ? 503 : 500 });
  }
}
