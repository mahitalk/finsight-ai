export interface Chunk {
  id: number;
  page: number; // 1-based page number in the PDF
  text: string;
  embedding: number[];
}

export interface StoredDocument {
  id: string;
  name: string;
  totalPages: number;
  chunks: Chunk[];
  createdAt: number;
}

export interface Source {
  n: number; // citation number shown to the user: [1], [2] ...
  page: number;
  text: string;
  score: number;
}

/**
 * Splits each page into overlapping chunks so an answer can cite the exact page.
 * Chunks never cross a page boundary.
 */
export function chunkPages(
  pages: string[],
  size = 1000,
  overlap = 200
): { page: number; text: string }[] {
  const out: { page: number; text: string }[] = [];
  pages.forEach((raw, i) => {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text) return;
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + size, text.length);
      // Prefer to end on a sentence or word boundary.
      if (end < text.length) {
        const slice = text.slice(start, end);
        const cut = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf(" "));
        if (cut > size * 0.5) end = start + cut + 1;
      }
      out.push({ page: i + 1, text: text.slice(start, end).trim() });
      if (end >= text.length) break;
      start = end - overlap;
    }
  });
  return out;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

export function topK(chunks: Chunk[], query: number[], k = 5): Source[] {
  return chunks
    .map((c) => ({ chunk: c, score: cosineSimilarity(c.embedding, query) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map(({ chunk, score }, i) => ({ n: i + 1, page: chunk.page, text: chunk.text, score }));
}

/**
 * In-memory document store. Kept on globalThis so it survives hot reloads in dev.
 * Documents are lost when the server restarts — fine for a demo.
 */
const g = globalThis as unknown as { __finsightDocs?: Map<string, StoredDocument> };
export const documents: Map<string, StoredDocument> = (g.__finsightDocs ??= new Map());
