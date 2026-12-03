# pdf.js stays out of the server bundle

The server reads uploaded resume PDFs with pdf.js, which must load from `node_modules` at runtime: bundled, it breaks. So `pdfjs-dist` is in `serverExternalPackages` in `next.config.ts`.
