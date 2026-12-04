/**
 * Compact embeddings for sending between server and browser.
 *
 * Each vector is scaled so its largest value is 127 and stored as 8-bit integers (base64).
 * That is 4x smaller than float32 and ~10x smaller than JSON numbers. Cosine similarity
 * ignores scale, so the quantised vectors rank chunks almost exactly like the originals.
 */
export function packVector(v: number[]): string {
  let max = 0;
  for (const x of v) max = Math.max(max, Math.abs(x));
  const scale = max ? 127 / max : 0;
  const q = Int8Array.from(v, (x) => Math.round(x * scale));
  let bin = "";
  for (const b of new Uint8Array(q.buffer)) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function unpackVector(packed: string): Int8Array {
  const bytes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
  return new Int8Array(bytes.buffer);
}
