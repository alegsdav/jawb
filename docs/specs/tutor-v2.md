# Resume Tutor v2 — build spec

Builds on v1 (`docs/specs/tutor-v1.md`, read §2, §4, §8–§10 first). Same process: a Step 0 contracts commit, then
parallel workstreams in their own worktrees, each owning its files. Contract changes go through the orchestrator.

## 1. Product decisions (settled with the owner)

1. **React to edits.** When the student stops typing in an entry for ~10 s and its text changed materially (not a
   typo: ≥ 3 words changed, or any number added/removed/changed), the tutor re-checks only the changed bullets with
   one cheap model call. It updates `tutor_profile.priorities` silently. It never fires per keystroke and never
   re-reads the whole resume for one edit.
2. **Nudges are decisive, not questions.** After a re-check, if a bullet can clearly be stronger, the tutor posts a
   short message that critiques it and hands over the fix, so the student only has to say yes. Shape:
   one sentence on what would make it stronger ("This bullet would hit harder with numerical impact.") plus either a
   `propose_edit` with a concrete rewrite (one tap: Apply) or `show_examples` with strong examples for that bullet.
   Optional `ask_question` chips must be yes-shaped ("Apply it", "Show me examples"), never open questions like
   "want to add who used it?". The message lands quietly in the chat; if the Tutor tab isn't visible (About Me, or
   the Resume tab on phones), the Tutor tab shows a small dot. No pop-ups, no marks in the document.
3. **Nudge frequency** comes from `tutor_profile.settings.nudges`: `on` = at most one nudge per 10 min, `low` = at
   most one per day, `off` = none. Default `on`. The control lives in About Me; each nudge has a "Fewer nudges" link
   (on → low → off). **All numbers live in one config module** (`src/lib/tutor/config.ts`) with env overrides, never
   inline.
4. **Auto-link facts.** A fact saved without an experience is compared (embeddings) against the student's
   experiences: high confidence → link silently (visible in About Me); medium → the tutor asks "Is this from your
   VSee internship?" with the likely experiences as chips; low → stays under "Other things you've told me".
   Thresholds in config.
5. **Retrieval fallback.** When the memory block exceeds ~20k tokens (config), the prompt carries the profile and
   goals, the experiences relevant to the current message + selection, and the top ~40 facts by similarity (config),
   instead of everything.
6. **Tutor usage bucket.** Tutor messages get their own bucket so chat can't lock out tailoring: 60/hour and
   300/day by default (config + per-user overrides in `ai_quotas`, like today). Read real token costs from
   `ai_usage` before finalising numbers.
   **Ring:** the profile avatar in the sidebar gets a ring that fills toward whichever limit is closest (all buckets:
   analyses, quick actions, tutor), amber ≥ 80 %, red at 100 %. Clicking the profile or the ring opens the existing
   glassy grey profile popup (`Menu` in `src/components/Sidebar.tsx`): settings items above (Account, Sign out, …),
   and the usage breakdown at the bottom of the popup (each bucket: used/limit and when it resets). The standalone
   `UsageMeter` above the profile goes away (its content moves into the popup).
7. **Suggestion-choice logging (opt-in).** Asked once, as an inline card in the chat the first time the student
   picks an example: "Help improve Jawb by sharing which suggestions you pick? Anonymized." [Yes] [No thanks]; the
   About Me toggle stays. Logged per pick: the examples shown, which one was picked, and coarse context (experience
   kind, target-role category, skill tags) — no user id, no names/companies/schools/numbers. Logging is ALSO gated by
   a server flag (`TUTOR_PREF_LOGGING=on`, default off) that stays off until the owner approves the privacy-policy line
   drafted in `docs/privacy/suggestion-logging.md`.
8. **Mobile.** On phones the tutor becomes a bottom sheet over the resume (peek / half / full), so the bullet and the
   chat are visible together; tap targets ≥ 44 px; the on-screen keyboard never covers the composer
   (`visualViewport`-aware).

## 2. Step 0 contracts (one agent, serial, reviewed before anything else)

- `supabase/migrations/0013_tutor_v2.sql` (idempotent, style of 0012):
  - `tutor_profile.nudge_state jsonb not null default '{}'` — `{ last_nudge_at?: string, checked?: Record<bullet_id, text_hash> }`.
  - `ai_quotas`: `tutor_hour_limit int`, `tutor_day_limit int` (null = config default, ≥ 0 check).
  - `ai_usage`: allow weight `'tutor'` (recreate its check constraint).
  - `reserve_tutor_call(p_action text, p_hour_limit int, p_day_limit int) returns uuid` — atomic, counts the caller's
    `'tutor'` rows in the last hour and day (same pattern as `reserve_ai_call`, security definer, `search_path=''`,
    respects per-user overrides); a matching usage-summary function or an extension of the existing one.
  - `suggestion_choices(id uuid pk, created_at, shown jsonb not null, picked int not null, context jsonb not null
    default '{}')` — **no user_id**; RLS: authenticated may INSERT only; no SELECT/UPDATE/DELETE policies.
- `src/lib/tutor/config.ts`: every tunable number with env override + defaults (nudge intervals per level, idle ms,
  material-change thresholds, auto-link high/medium cosine, retrieval token budget + top-k, tutor hour/day limits,
  pref-logging flag). Pure, unit-tested parsing (bad env → default).
- Types/contracts: `src/lib/tutor/types.ts` additions (`NudgeState`, `TutorSettings.nudges` already exists);
  `src/lib/tutor/api-contract.ts`: `POST /api/tutor/react` request `{ entry_id: string; bullets: { bullet_id: string;
  text: string }[] }` → `{ nudged: boolean; message?: TutorMessage }`; `POST /api/tutor/choice`
  `{ shown: string[]; picked: number; context: ChoiceContext }` → `{ ok: true }`; usage summary type with the tutor
  bucket; zod schemas. Stub routes returning fixtures.
- `AI_WEIGHTS`: `tutor_message` and `tutor_react` → `'tutor'` weight (keep `tutor_onboard` heavy). `withAiBudget`
  routes the `'tutor'` weight to `reserve_tutor_call`.

## 3. Workstreams (parallel after Step 0)

| | Owns | Builds |
|---|---|---|
| **A. Reactivity + nudges** | `src/lib/tutor/editWatch.ts` (new hook: per-entry idle + material-change detection, pure diff helpers), `src/app/api/tutor/react/**`, `src/lib/tutor/react.ts` (critique prompt + decision), small additive wiring in `resume/page.tsx` (call the hook) and `TutorPane.tsx` (dot + append the nudge message), the nudge setting control in `AboutMe.tsx`, "Fewer nudges" link in `TutorThread.tsx` | §1.1–1.3 |
| **B. Auto-link + retrieval** | `src/lib/tutor/{autolink,retrieval}.ts`, hooks in `runtime.ts` save path and `prompt.ts` context builder, experience embeddings (compute lazily on create/backfill) in `memoryStore.ts` | §1.4–1.5 |
| **C. Usage bucket + ring** | `aiBudget.ts`, `/api/usage`, `UsageMeter.tsx` (becomes the popup's breakdown), `Sidebar.tsx` profile ring + popup layout | §1.6 |
| **D. Choice logging** | `/api/tutor/choice/**`, `src/lib/tutor/choices.ts` (scrubbing + context), consent card in `ExamplesCard.tsx`, `docs/privacy/suggestion-logging.md` | §1.7 |
| **E. Mobile sheet** | `resume/page.tsx` phone layout, `src/components/tutor/TutorSheet.tsx` (new), composer keyboard handling | §1.8 |

A and E both touch `resume/page.tsx`: A adds only a hook call + props; E owns layout. Keep diffs minimal so the
orchestrator can merge.

## 4. Acceptance (each workstream)
`rm -rf .next`, `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build` clean; pure logic unit-tested; no
change to job pages; production E2E by a tester agent after deploy. Migration 0013 must be applied in Supabase
before deploying anything that uses it (the orchestrator cannot apply it — the owner runs it).
