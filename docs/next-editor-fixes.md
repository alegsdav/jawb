# Resume editor: state and open items

The resume is a plain rich-text document (resume version 4, `Resume.doc`, TipTap JSON; contract in
src/lib/doc/types.ts). The editor is TipTap (src/components/ResumeDocument.tsx, extensions in src/lib/doc/extensions.ts).
There are no sections or line kinds: what the AI needs (name, contact, headings, entries, bullets, with paragraph ids)
is derived by src/lib/doc/outline.ts and cached on the Resume as `header`/`sections` by `withDoc`. Every write must
change `doc` and go through `withDoc`.

Key files: src/lib/doc/model.ts (flatten/build and paragraph edits), src/lib/doc/legacy.ts (v1-3 migration),
src/lib/import/pdfToDoc.ts (PDF import as is: fonts, sizes, bold/italic, alignment, bullets, tabs, rules, margins, links; no AI), src/lib/import/textToHarvard.ts (pasted text: AI parse into the Harvard template), src/lib/docRender.ts + ResumeView.tsx + ResumePdf.tsx
(read-only and PDF), src/components/aiHighlights.ts (AI tints, dots, changed bar), src/lib/template.ts (Harvard
template: pasted-text import, resume.ts), src/lib/tailor.ts / jobSync.ts / master.ts (paragraph-level pull, save-as-master, 3-way merge).

## Known limitations
- The outline is a heuristic (all-caps / bordered / known heading words). In a document with no bordered, all-caps or
  larger known heading word, the known heading words vote on boldness: a known word set in the other boldness from most
  of them is read as an entry, unless it is plain. So an entry titled with a heading word ("Volunteer") is read right
  only when its boldness differs from the headings'. Two plain lines in a row can be read as one entry, the second as
  the first's subtitle.
- "Save as master" keeps formatting the master changed after the copy was made, except a list change (an indent, or
  switching between bulleted, numbered and plain), and except for copies made before this change or last saved by a
  tab still running an older version, which fall back to comparing text only.
- PDF import: scanned PDFs need text. The space above a paragraph whose text differs in size from the text above it is
  measured with a fixed ascent of 0.92em: right for Calibri, Arial and Times to about 0.03pt per point of size
  difference, further off in a font with a much different ascent. A link whose label is in another font is placed by proportional width and can
  be a character or two off (Calibri, Arial and Times are placed by the widths of their metric-compatible faces).

## How to verify
`npx tsc --noEmit -p .`, `npx eslint src tests`, `npx vitest run`, `npm run build`. For UX: a temporary public
route under `src/app/login/<sandbox>/` (paths under /login skip auth) rendering ResumeDocument with an `actionsSlot`,
dev server with `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=dummy npx next dev`, driven
by Playwright with short pauses between a typed burst and the next click (ProseMirror, like any contenteditable editor,
ignores selection changes for a moment after it updates the DOM). Delete the sandbox and `.next` afterwards.
