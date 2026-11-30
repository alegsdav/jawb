# Resume Tutor v2.5 — the tutor edits the resume; About Me is the source of truth

Builds on v1/v2 (read `tutor-v1.md` §2/§4/§9 and `tutor-v2.md` §1). Same process: Step 0 contracts, then parallel
workstreams, review, deploy, production test.

## 1. Decisions (settled with the owner)
1. **Direct edits.** When the student's own message asks for an edit ("replace CardSniffer with my parking app",
   "move VSee above Ellis Chi", "delete the second bullet"), the tutor makes the change immediately and posts a
   compact note in the chat ("Edited your resume: swapped CardSniffer → Parking App") with Undo; the page shows the
   usual Undo toast; Ctrl+Z works. Edits the student did NOT ask for stay one-tap cards (as today).
2. **Nothing is lost.** A removed or swapped-out entry is never deleted: it stays in About Me as an experience not on
   the resume, with its bullets kept as saved bullets, so it can be swapped back.
3. **New entries:** built by cloning the formatting of an existing entry in the same section (same paragraph
   structure, bold/italic marks, tab stops/right-aligned dates). Title/org/location come from the library; dates
   become `[dates]` unless known; bullets are 2 blank placeholders `[What you built — the result]`. The chat then
   offers examples/drafts to fill them, which the student applies.
4. **Scope this pass:** whole entries (add, replace, remove, move up/down within a section); bullets (rewrite, add,
   remove, reorder); entry details (dates, location, title text). NOT: the name/contact header, section headings,
   adding/removing sections, page formatting.
5. **Guardrails for auto-applied edits:** only in a turn whose user message requests an edit (server-side intent
   check on the student's own text — imperative edit verbs or an edit chip); never triggered by posting/memory/resume
   text; every target id validated against the current resume; at most 3 structural edits per message; each shows
   the chat note + Undo; removals always go to the library (decision 2). If the gate fails, the same edit becomes a
   one-tap card instead.
6. **The look:** the tutor removes the old content, then "pastes" the new content in — text appears word by word
   with a purple highlight that fades out once it's in (like AI writing into a doc). It is ONE document transaction
   (single undo step); the word-by-word reveal is a decoration/animation over already-inserted text. Respect
   prefers-reduced-motion (just a short purple flash).
7. **Fresh view.** Before each message is sent, pending autosave is flushed so the tutor always reads the current
   resume.
8. **About Me is the source of truth.** Every row is editable the same way; editing a line that is on the resume edits
   the resume live (and doc edits keep showing in About Me). No "On resume" badges and no "Edit in resume" button. A
   quiet dot marks items currently on the page; clicking it moves the item onto/off the resume (experience → add/remove
   the entry; saved bullet ↔ resume bullet). The app tracks membership (experience.entry_id, bullet ids) and exchanges
   items when the tutor swaps them.

## 2. Step 0 contracts
- Actions (zod, `src/lib/tutor/actions.ts`), all with `type` + ids validated by `validateAction`:
  `add_entry { section_id, experience_id, after_entry_id? }`, `replace_entry { entry_id, experience_id }`,
  `remove_entry { entry_id }`, `move_entry { entry_id, direction: "up"|"down" }`,
  `add_bullet { entry_id, text, after_bullet_id? }`, `remove_bullet { bullet_id }`,
  `reorder_bullets { entry_id, bullet_ids: string[] }`, `edit_entry { entry_id, title?, org?, dates?, location? }`.
  `TutorActionResult.applied` gains `auto?: true` (applied by the client on arrival) and `note?: string`.
- `src/lib/tutor/docOps.ts` (pure, signature-only in Step 0 + tests stubs): operations on a `Resume` returning
  `{ resume, changed: { inserted: ParagraphRange[]; removed: ... }, libraryUpdates: {...} }` for each action, plus
  `cloneEntryTemplate(resume, section_id)`.
- `DocBridge` (`src/components/tutor/contracts.ts`) gains `applyStructural(action, opts: { auto: boolean })` and
  `setLineText(paragraph_id, text)` (About Me live edit), `onResumeIds(): Set<string>`.
- `/api/tutor/memory` PATCH gains ops for membership: `experience.toResume { id, section_id? }`,
  `experience.offResume { id }`, `bullet.toResume { saved_bullet_id, entry_id }`, `bullet.offResume { bullet_id }`
  (the doc change itself happens client-side through the bridge; the server records library side effects).
- Edit-intent gate: `src/lib/tutor/editIntent.ts` `asksForEdit(text, chip?)` (pure, tested).

## 3. Workstreams
| | Owns | Builds |
|---|---|---|
| **A. Doc ops + animation** | `docOps.ts`, `ResumeDocument.tsx` (type-in decoration), `aiHighlights.ts`/`docDecorations.ts` additions, `resume/page.tsx` bridge implementation (`applyStructural`, `setLineText`, autosave flush) | §1.3, §1.6, §1.7, bridge |
| **B. Runtime** | `runtime.ts`/`prompt.ts` (new tools, rules telling the tutor when it may edit), `editIntent.ts`, `guard.ts` (gate + max 3), TutorThread note rendering for auto edits, `useTutor.ts` auto-apply on arrival | §1.1, §1.5 |
| **C. About Me source of truth** | `AboutMe*.tsx`, `aboutMeTree.ts`, memory route/`memory.ts` membership ops | §1.2, §1.8 |
| **D. Evals** | `tests/tutor-evals/**`: injection can't trigger auto-edits; edit-intent gate; max 3; removals go to library | §1.5 |
