# pdf.js stays out of the server bundle

The server reads uploaded resume PDFs with pdf.js, which must load from `node_modules` at runtime: bundled, it breaks. So `pdfjs-dist` is in `serverExternalPackages` in `next.config.ts`.

The import screen reads a PDF in the browser first (`src/lib/import/importPdf.ts`, with the pdf.js worker from `src/lib/import/pdfWorker.ts`), loaded on demand when the screen opens, so nothing is uploaded. The server route (`src/app/api/parse-resume`) is the fallback when the browser reader throws any error other than `NoTextError`, and for pasted text.
