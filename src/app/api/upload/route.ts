import { extractText, getDocumentProxy } from "unpdf";
import { embedTexts, friendlyError } from "@/lib/gemini";
import { chunkPages } from "@/lib/rag";
import { packVector } from "@/lib/vectors";

// Vercel rejects request bodies above 4.5 MB, so stay under that.
const MAX_BYTES = 4 * 1024 * 1024;

/**
 * PDF -> page text -> chunks -> embeddings. The server keeps nothing: the chunks and their
 * (compressed) embeddings go back to the browser, which works on any serverless instance.
 */
export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");

    if (!(file instanceof File)) {
      return Response.json({ error: "Please choose a PDF file." }, { status: 400 });
    }
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      return Response.json({ error: "Only PDF files are supported." }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return Response.json({ error: "PDF is larger than 4 MB." }, { status: 400 });
    }

    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    const { totalPages, text } = await extractText(pdf, { mergePages: false });

    const pieces = chunkPages(text);
    if (pieces.length === 0) {
      return Response.json(
        { error: "No text found. Scanned (image-only) PDFs are not supported yet." },
        { status: 422 }
      );
    }

    const vectors = await embedTexts(
      pieces.map((p) => p.text),
      "RETRIEVAL_DOCUMENT"
    );

    return Response.json({
      name: file.name,
      totalPages,
      chunks: pieces.map((p, i) => ({ page: p.page, text: p.text, embedding: packVector(vectors[i]) })),
    });
  } catch (err) {
    console.error("Upload failed:", err);
    const raw = err instanceof Error ? err.message : String(err);
    const fromGemini = /GEMINI_API_KEY|API key|429|500|503|UNAVAILABLE|RESOURCE_EXHAUSTED|quota|demand/i.test(raw);
    const message = fromGemini ? friendlyError(err) : "Could not read this PDF. Is it a valid, unlocked PDF file?";
    return Response.json({ error: message }, { status: 500 });
  }
}
