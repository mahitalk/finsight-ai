# FinSight AI — chat with your financial documents

Upload an annual report, bank statement or any financial PDF and ask questions in plain English.
FinSight AI finds the relevant passages (RAG), streams an answer from Google Gemini, and cites the
exact page — click a citation and the PDF viewer jumps to that page.

<!-- Add a screenshot or GIF here: ![FinSight AI demo](docs/demo.gif) -->

## Features

- **PDF upload** with drag and drop (text-based PDFs up to 4 MB)
- **Retrieval-augmented generation (RAG)**: page-aware chunking, Gemini embeddings, cosine-similarity search
- **Streaming answers** rendered as Markdown (bullets, tables)
- **Clickable citations** `[1]` that open the source page in the built-in PDF viewer
- **Follow-up questions** use the recent chat history
- Grounded prompt: the model answers only from the document and says when it can't find something

## Tech stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS · Google Gemini API (`@google/genai`) · unpdf · react-markdown

## How it works

1. **Upload** — `POST /api/upload` extracts text page by page with `unpdf`.
2. **Chunk** — each page is split into ~1,000-character chunks with 200 characters of overlap; chunks never cross pages, so every chunk keeps its page number.
3. **Embed** — chunks are embedded with `gemini-embedding-001` (`RETRIEVAL_DOCUMENT`), compressed to 8-bit vectors and sent back to the browser. The server stores nothing, so it runs on any serverless instance.
4. **Retrieve** — `POST /api/embed` embeds the question (`RETRIEVAL_QUERY`); the browser picks the top 5 chunks by cosine similarity.
5. **Answer** — `POST /api/chat` sends those chunks to Gemini as numbered sources and streams the answer back; citations link to the source pages.

```
src/
  app/page.tsx              Upload screen, PDF viewer, chat UI
  app/api/upload/route.ts   PDF -> text -> chunks -> embeddings
  app/api/embed/route.ts    Question -> embedding
  app/api/chat/route.ts     Streaming Gemini answer from the chosen sources
  lib/gemini.ts             Gemini client, retries, model fallback
  lib/rag.ts                Chunking, cosine similarity, top-k retrieval
  lib/vectors.ts            8-bit vector compression
scripts/make-sample-pdf.mjs Generates the sample report in public/
```

## Run it locally

1. Get a free Gemini API key at https://aistudio.google.com/apikey
2. Copy `.env.example` to `.env.local` and paste your key:
   ```
   GEMINI_API_KEY=your-key-here
   ```
3. Install and start:
   ```
   npm install
   npm run dev
   ```
4. Open http://localhost:3000 and upload a PDF, or click **Try the sample annual report**.

## Deploy

Deploy to Vercel and add `GEMINI_API_KEY` under Project → Settings → Environment Variables.
The app is stateless: the indexed document lives in the browser tab, so reloading the page means uploading again.
Vercel limits request bodies to 4.5 MB, hence the 4 MB PDF limit.

## Ideas for next steps

- Persist embeddings in a vector database (pgvector, Chroma or Pinecone)
- Support several documents and compare them
- OCR for scanned PDFs
- Unit tests for chunking and retrieval (Vitest)
