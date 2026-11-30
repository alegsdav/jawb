# Tailoring rework (v3) — parked notes

Status: **parked** by the owner (2026-11-30) until the master-resume tutor is finished. Nothing here is built.
These notes capture what was discussed so the rework can start from them.

## Why
- Today tailoring (`/api/analyze`, `analyzePrompt` in `src/lib/prompts.ts`, `src/app/(app)/jobs/[id]/page.tsx`) is a
  one-shot report card. Its rules (shared `RULES`) only allow rewording existing bullets — "never suggest adding content
  or sections the resume doesn't have" — so results mostly rephrase what the student already wrote.
- `cloneForJob(master)` (`src/lib/tailor.ts`) copies the master; facts reach the prompt but can't become entries.
- The master tutor (v1/v2) built a superset memory: `experiences` (on or off the one-pager), facts, saved bullets,
  embeddings, and About Me. Tailoring is where that superset pays off.

## Proposed decisions (recommended answers; owner has not confirmed them yet)
1. **v3 includes the tailoring rework itself**, using the tutor's looser rules: real rewrites with the posting's
   keywords, swaps from the library, unbacked numbers → `[# … — strong: …]` placeholders (the one number rule in
   `src/lib/tutor/numbers.ts`). Every change is a suggestion the student applies.
2. **Job page UI = the tutor pane, scoped to the job.** Same chat/chips/cards, a per-job thread, shared memory. Opener
   like "Here's how to fit this resume to Shopify: 3 swaps, 4 keyword rewrites." The old analysis panel goes away on
   job pages.
3. **What tailoring may change (job copy only, never the master), each one-tap Apply + Undo:** reword a bullet toward
   the posting's keywords; swap a bullet for a stronger one from the library/facts; swap a whole experience (library
   item replaces a weaker one); reorder sections/bullets by relevance; add skills the student actually has; propose cuts
   to get back to one page.
4. **Ranking:** posting requirements ↔ experiences/facts by embeddings, plus one model pass that explains each pick.
   Show the reason ("Matches 'React, real-time data' in the posting"), never a numeric fit score.
5. **Posting = untrusted input.** Same fencing as the tutor; posting text can never become a fact; only the student's
   facts can back a claim. Evals get posting-injection cases against the job tutor.
6. **Public `/playbook` page:** ~10–12 resume rules, each with a short why, a strong/weak example and real cited
   sources (university career centers, recruiter studies) gathered and verified by a research agent; "last reviewed"
   date; owner approves before publishing. Tutor "Resume rule: …" pills link to the right section.
7. **Curated example library:** deferred until the opt-in choice log (`suggestion_choices`, gated by consent +
   `TUTOR_PREF_LOGGING=on` + the privacy text in `docs/privacy/suggestion-logging.md`) has a few hundred picks.
   Optional interim: a small hand-reviewed starter set per common role from the playbook examples.
8. **Job page pieces:** report card, `CoachPanel`, `BulletQuestions` and the coloured highlights are replaced by the
   job tutor; the cover letter tab stays as is; the job's Facts tab merges into About Me.
9. **Process:** contracts step (job-scoped thread/actions on the job copy), then parallel workstreams — A job tutor
   runtime + swap/rewrite actions; B job page UI; C posting ↔ library ranking; D playbook research + page; E evals —
   then review, deploy, production test.

## Things to reuse when starting
- Tutor runtime (`src/lib/tutor/runtime.ts`), prompt fencing (`prompt.ts`), action validation (`actions.ts`, `guard.ts`),
  number rule (`numbers.ts`), doc bridge + apply/undo (`docBridge.ts`), autolink/retrieval (`autolink.ts`,
  `retrieval.ts`), structural doc edits from v2.5 (`docOps.ts`, see `tutor-v2.5.md`).
- Open questions for the owner at restart: confirm 1–9 above; what (if anything) of their own tailoring rework exists.
