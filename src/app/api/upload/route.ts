import { extractText, getDocumentProxy } from "unpdf";
import { embedTexts, friendlyError } from "@/lib/gemini";
import { chunkPages, documents, type StoredDocument } from "@/lib/rag";

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB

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
      return Response.json({ error: "PDF is larger than 15 MB." }, { status: 400 });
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

    const doc: StoredDocument = {
      id: crypto.randomUUID(),
      name: file.name,
      totalPages,
      chunks: pieces.map((p, i) => ({ id: i, page: p.page, text: p.text, embedding: vectors[i] })),
      createdAt: Date.now(),
    };
    documents.set(doc.id, doc);

    return Response.json({
      id: doc.id,
      name: doc.name,
      totalPages,
      chunkCount: doc.chunks.length,
    });
  } catch (err) {
    console.error("Upload failed:", err);
    const raw = err instanceof Error ? err.message : String(err);
    const fromGemini = /GEMINI_API_KEY|API key|429|500|503|UNAVAILABLE|RESOURCE_EXHAUSTED|quota|demand/i.test(raw);
    const message = fromGemini ? friendlyError(err) : "Could not read this PDF. Is it a valid, unlocked PDF file?";
    return Response.json({ error: message }, { status: 500 });
  }
}
