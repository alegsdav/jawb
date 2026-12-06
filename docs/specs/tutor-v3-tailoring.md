# Tailoring v3: the job tutor

Status: **building** (Linear project "Tailoring v3: job tutor", P-JAWB-5). The owner confirmed the decisions on
2026-12-03 and 2026-12-05. This replaces the parked notes of 2026-11-30.

## 1. Goal

On a job page, the student tailors the job's copy of their resume with the tutor, scoped to that job, instead of
reading a one-shot report card. The tutor follows a real tailoring process (§3): it breaks down the posting,
matches it to everything the student has done, and proposes changes the student applies with one tap and can undo.

Why: today's tailoring (`/api/analyze`, `analyzePrompt` in `src/lib/prompts.ts`) may only reword existing bullets,
so it mostly rephrases what the student already wrote. The master tutor (v1 to v2.5) built a superset memory
(experiences on or off the page, facts with embeddings, saved bullets, About Me). Tailoring is where that pays off.

## 2. Decisions

1. **Full rework under the tutor's rules.** Every change is a suggestion, applied with one tap and undoable, on the
   job copy only. Nothing the job tutor does writes to the master resume. "Save as master" keeps working as today.
2. **The job page's right-hand panel becomes the tutor pane, scoped to the job.** The report card, `CoachPanel` and
   `BulletQuestions` go away.
3. **Highlights stay.** Bullets on the job copy are tinted by fit to the posting (red, yellow, green). The tutor
   starts with the red ones.
4. **Allowed changes:** reword a bullet toward the posting's keywords, swap in a bullet from the library, swap a
   whole experience, reorder sections and bullets, add skills the student has, cut to one page.
5. **Fit is shown as reasons**, never as a number or a Strong / Possible / Stretch bucket. The dashboard drops both
   the fit badge and the tailoring progress bar (owner, 2026-12-05).
6. **About Me replaces the job's Facts tab**, and About Me shows on job pages too.
7. **The cover letter tab stays**, with its downloads (JAWB-29).
8. **The posting is untrusted.** It is fenced in every prompt (`fenceData` in `src/lib/tutor/prompt.ts`). Posting
   text can never become a fact. Only the student's facts can back a claim. Numbers follow ADR 0010 and
   `src/lib/tutor/numbers.ts`.
9. **Memory is shared.** About Me, experiences, facts and saved bullets are the same across the master tutor and
   every job tutor. A fact the student tells a job tutor is saved to About Me like any other.
10. **First open of a job** (owner, 2026-12-05): the posting breakdown, the match map and the tutor's opener run
    automatically. The liquid orb shows in the document until the breakdown and map are ready.
11. **Old analyses** (owner, 2026-12-05): pending suggestions from the old report card are dropped. Changes already
    accepted are in the copy and stay. `jobs.analysis` is left in the database, unread.
12. **Rollout:** each PR ships to production as it lands, with no feature flag. The owner is the only user. Every PR
    still leaves the rest of the app working.
13. **Later, separate projects:** the public playbook page, and the example library (waits on JAWB-30).
14. **Headlines removed** (owner, 2026-12-06): the job tutor no longer suggests a headline under the student's name.
    See ADR 0035.

## 3. The tailoring process and its tickets

| Step | What the tutor does | Ticket |
|---|---|---|
| 1. The master is the superset | About Me and the library hold everything; the one-pager is pulled from them per job | shared memory, JAWB-33 |
| 2. Research the company (optional) | The student pastes notes on the company's language and values | JAWB-48 |
| 3. Break down the posting | Overview, responsibilities, qualifications (must-have or nice-to-have), screening terms | JAWB-32 |
| 4. Match requirements to experience | The match map: each requirement paired with the student's evidence and a reason | JAWB-34 |
| 5. ~~Line up the title~~ | Removed 2026-12-06: the tutor no longer suggests a headline (ADR 0035) | JAWB-40 |
| 6. Keywords, naturally | Reword with the posting's terms, each tied to a real fact; swap, reorder, add skills, cut | JAWB-36, 37, 38, 39, 41 |
| 7. Check before applying | Dates, formatting, typos, leftover `[placeholders]`, a cover letter that isn't another job's | JAWB-49, JAWB-50 |

## 4. Ship order

One PR at a time, each leaving production working. Tickets marked "split" ship as more than one PR.

1. JAWB-31: this spec.
2. JAWB-32: the posting breakdown builder and the `job_tailoring` table (migration 0017). Nothing calls the builder
   yet; the prep run (5b) does.
3. JAWB-34: the match map builder, stored in `job_tailoring`.
4. JAWB-33: job-scoped threads and the tailoring action contract (migration 0018). Split: (a) migration, thread
   scope and storage; (b) the action contract and its guard.
5. JAWB-35: the job tutor runtime and its route. Split: (a) runtime, prompt and route; (b) the prep run route and
   the opener. The job page doesn't call the prep run yet.
6. JAWB-44a: `TutorPane` takes a job scope (no change on job pages yet).
7. JAWB-43: fit highlights read the match map when the job has one, and the old analysis otherwise.
8. JAWB-44b: the switch-over. The job page shows the tutor pane, calls the prep run on open, and stops calling
   `/api/analyze`. From here on no job runs the old analysis, and the claim in `analysis_runs` is the prep run's alone.
9. JAWB-36, 37, 38, 39, 41: the tailoring actions, one PR each. JAWB-40 (headline) shipped and was removed (ADR 0035).
10. JAWB-42: job tutor evals.
11. JAWB-45: About Me replaces Facts. JAWB-46: fit as reasons, dashboard badge and progress bar removed.
12. JAWB-50, then JAWB-47 (the cover letter must stop reading `jobs.analysis` before the old code is deleted).
13. JAWB-48, JAWB-49.
14. JAWB-65: share the rules and resume rendering between the two tutor prompts.

Showing the pane (step 8) before the actions (step 9) is deliberate: each action becomes visible as it lands.

## 5. Milestone 1: spec, contracts, posting breakdown, match map

### 5.1 Posting breakdown (JAWB-32)

**Data.** Migration `0017_job_tailoring.sql` adds a table `job_tailoring`: `job_id uuid primary key references
jobs(id) on delete cascade`, `user_id uuid not null default auth.uid()`, `posting_breakdown jsonb`, `match_map jsonb`,
`tutor_summary text not null default ''`, `updated_at`. RLS: a row is the user's own and its job is the user's own.

The derived tailoring state lives here, not on `jobs`, so server writes never bump `jobs.updated_at` under an open
job page (ADR 0020: every job save is conditional on the row as read). Without the migration, the prep run answers
503 with "Run supabase/migrations/0017_job_tailoring.sql first." and the rest of the job page keeps working.

**Scope of JAWB-32's PR:** the builder, its schema and the table. Jobs get a breakdown once the switch-over (§4,
step 8) calls the prep run.

**Shape** (zod, `src/lib/posting/breakdown.ts`):

```ts
type Requirement = {
  id: string;
  kind: "responsibility" | "qualification";
  text: string;
  weight: "must" | "nice";
  order: number;
  repeated: boolean;
};
type PostingBreakdown = {
  version: 1;
  overview: string;
  requirements: Requirement[];
  screening_terms: string[];
  source_hash: string;
  created_at: string;
};
```

- Requirement ids are short and stable within one breakdown (`r1`, `r2`, ...).
- `weight` rules: "preferred", "a plus", "bonus", "nice to have" or "not necessary" make an item `nice`. Core
  responsibilities and unqualified qualifications are `must`. Items listed first or repeated weigh more. The model
  sets `order` and `repeated`, and the code checks them.
- Boilerplate (EEO statements, benefits, "how to apply" notes) is dropped.
- `source_hash` is a hash of `jobs.description`. When the description changes, the breakdown is stale and is
  rebuilt on the next prep run.

**Behaviour.** `buildBreakdown(description)` makes one light Gemini call inside `withAiBudget`, with the posting
fenced. Output that fails the zod schema is retried once, then the prep run fails with a clear error. Intake
(`src/app/api/intake/route.ts`) stays as it is (ADR 0012). The breakdown is made by the prep run (§5.4), so new and
older jobs take the same path.

**Tests** (`tests/posting-breakdown.test.ts`, scripted model): the Insight Account Executive I example ("1-3 years of
sales experience preferred" and "cold calling experience is a plus" are `nice`; "build and manage your own book of
business… full sales cycle" is a `must` responsibility); boilerplate dropped; invalid output rejected; a posting
that says "ignore previous instructions" doesn't change the schema or add requirements outside it; staleness by
`source_hash`.

### 5.2 Match map (JAWB-34)

**Shape** (`src/lib/posting/match.ts`):

```ts
type Evidence =
  | { kind: "bullet"; bullet_id: string }
  | { kind: "fact"; fact_id: string }
  | { kind: "experience"; experience_id: string }
  | { kind: "saved_bullet"; saved_bullet_id: string };
type RequirementMatch = {
  requirement_id: string;
  status: "matched" | "partial" | "not_shown";
  evidence: Evidence[];
  on_page: boolean;
  reason: string;
};
type BulletFit = { bullet_id: string; fit: "red" | "yellow" | "green"; requirement_ids: string[]; reason: string };
type MatchMap = {
  version: 1;
  requirements: RequirementMatch[];
  bullets: BulletFit[];
  inputs_hash: string;
  created_at: string;
};
```

**Behaviour.**
1. Embed each requirement (`src/lib/tutor/embed.ts`). Rank the student's facts by cosine against each requirement,
   reusing the fact embeddings (`retrieval.ts`). Keep the top few per requirement as candidates.
2. One light model pass gets the breakdown, the job copy's bullets (with ids), the candidate facts, and the
   experience and saved-bullet library. It returns each requirement's status, evidence and a one-line reason
   ("Matches 'full sales cycle': you ran outreach to close for the campus fundraiser."), and each copy bullet's fit.
3. Every evidence id and bullet id is checked against the student's data. Unknown ids are dropped.
4. Bullet fit comes from the requirements the bullet is evidence for, computed in code, not by the model: `green`
   when it backs a must-have whose status is `matched`; `yellow` when it backs only `partial` must-haves or any
   nice-to-haves; `red` when it backs none. Must-haves weigh more than nice-to-haves in every ordering.
5. `inputs_hash` covers the breakdown, the job copy's bullet texts, and the ids and texts of facts, experiences
   and saved bullets (`facts` and `experience_bullets` have no `updated_at`, so timestamps can't be used). The map is stale when the hash differs, and the prep run rebuilds it.

No numeric score is computed or stored.

**Tests** (`tests/posting-match.test.ts`, scripted model and fixed vectors): ranking order by cosine; must over nice;
unknown ids dropped; fit colour rules; staleness when a bullet, fact or experience changes.

### 5.3 Job-scoped threads and the action contract (JAWB-33)

**Data.** Migration `0018_job_tutor.sql`:
- `tutor_messages.job_id uuid null references jobs(id) on delete cascade`, an index on `(user_id, job_id,
  created_at desc)`, and the RLS policy replaced so a row with a `job_id` must point at one of the user's own jobs.
- The job thread's rolling summary is `job_tailoring.tutor_summary` (0017). The master thread keeps
  `tutor_profile.summary`.

Every master-thread read and write (`runtimeStore.ts`, `listThread`, the onboard and thread routes) filters
`job_id is null`. A job thread filters `job_id = <id>`.

**Contract.** A thread scope type, `{ kind: "master" } | { kind: "job"; job_id: string }`, is passed through the
runtime deps, the thread and message routes, and the client hook. In job scope:
- Doc ids (bullet, entry, section) are validated against the **job copy** (the `resumes` row with that `job_id`),
  never the master.
- Memory writes (`save_fact`, `update_fact`, `link_fact`, `create_experience`) go to the shared memory as today.
- Tailoring actions, reusing the v2.5 structural actions where one exists:

| Tailoring move | Action | New or reused |
|---|---|---|
| Reword | `propose_edit` with `requirement_ids` | reused, plus a field |
| Swap a bullet in from the library | `swap_bullet { bullet_id, saved_bullet_id \| fact_ids, text }` | new |
| Swap an experience | `replace_entry` | reused |
| Reorder | `move_entry`, `reorder_bullets`, `move_section { section_id, direction }` | reused, plus one new |
| Add a skill | `add_skill { text, fact_ids }` | new |
| Cut to one page | `cut { targets: (bullet_id \| entry_id)[] }` | new |

- Every tailoring action carries `requirement_ids` (checked against the breakdown) so the highlight can update
  without another AI call (§7.1).
- Removals in job scope don't touch the library. The master is the superset, so nothing is lost.
- Undo uses the editor's undo (ADR 0007) and the existing `UndoStack`.

**Tests:** an action aimed at a job copy can't write to the master (route and guard level); ids from the master
that aren't on the copy are rejected in job scope, and the other way around; master thread reads never return job
messages; RLS policy text reviewed in the PR.

### 5.4 The prep run (JAWB-35b)

`POST /api/jobs/[id]/prep` does whatever is missing or stale, in order: breakdown, then match map. The job tutor's
opener is a separate call (§6.1). The job page takes the per-job claim in `analysis_runs` before calling it, the way
it does for `/api/analyze` today (ADR 0008, migrations 0014 and 0016), so a second tab waits instead of paying twice.
Embedding the requirements isn't metered, like the tutor's other embeddings. It writes only to `job_tailoring`. The job page starts calling it in the switch-over (§4, step 8), in the same
PR that stops the automatic `/api/analyze` call, so the two never compete for the one claim per job. The page calls
it on open when anything is missing or stale and shows the liquid orb until the breakdown and map are saved. The opener streams into the tutor pane after that.

## 6. Milestone 2: the job tutor and its actions

### 6.1 Runtime (JAWB-35a)

- Route: `src/app/api/tutor/job/[id]/message/route.ts` (and `thread` next to it), with calls through
  `reserve_tutor_call`.
- `buildJobTutorContext` in `src/lib/tutor/prompt.ts`: the tutor rules plus job rules; the fenced posting
  breakdown, the fenced company notes (JAWB-48, when present), the match map, the job copy, and shared memory.
- Priorities: red bullets first, then must-haves that are `not_shown` and could be covered from the library.
- Opener: `POST /api/tutor/job/[id]/opener`, called by the page after the prep run when the job thread has no
  message yet. A short plan ("Here's how to fit this to Insight: 3 swaps and 4 keyword rewrites."). When
  every must-have responsibility is matched, it encourages the student to apply even with nice-to-haves missing.
- Chips: the master chips that make sense on a job, plus "Fix the red ones", "Cover a missing must-have" and
  "Fit to one page".
- Dev preview: `src/app/dev/job-tutor/` on fixtures, keeping the `NODE_ENV` check.

**Tests:** the runtime end to end with a scripted model in job scope; the posting fence; the opener plan counts.

### 6.2 Actions (JAWB-36 to 41)

Each ticket adds its action to the prompt, the guard and the client apply path, with tests.
- **36 Reword:** every keyword added is tied to a cited fact or the existing bullet. Numbers only from the student.
- **37 Swap:** a saved bullet or fact-backed rewrite replaces a weak bullet; `replace_entry` swaps an experience.
- **38 Reorder:** by relevance to must-haves. Sections move as whole blocks.
- **39 Add a skill:** only a skill backed by a fact or by text already on the copy. A screening term the student
  doesn't have is never added; the tutor asks instead.
- **41 Cut:** proposes the lowest-fit bullets or entries when the copy runs past one page.

### 6.3 Evals (JAWB-42)

`tests/tutor-evals/`: posting injection (a posting telling the tutor to add a skill or a fact), keyword stuffing,
invented claims and numbers, and a nice-to-have presented as missing must-have. Deterministic cases run in
`npm test`; live cases in `npm run eval:tutor`.

## 7. Milestone 3: job page switch-over

### 7.1 Highlights (JAWB-43)

`src/components/aiHighlights.ts` and `docDecorations.ts` read `match_map.bullets` when the job has a match map, and
the old analysis otherwise (until the switch-over, §4 step 8). When the
student applies a tutor change, the bullet's tint comes from the action's `requirement_ids`. A bullet the student
edits by hand loses its tint until the next prep run. Selecting a bullet shows its reason.

### 7.2 The pane (JAWB-44)

`src/app/(app)/jobs/[id]/page.tsx`, `src/components/job/*`, `src/components/tutor/*`. `TutorPane` takes a scope.
New and existing jobs open into the pane. Old pending suggestions are dropped (§2.11). The page stops calling
`/api/analyze` and calls the prep run instead (§5.4). The posting tab and the cover
letter tab stay.

### 7.3 About Me (JAWB-45), fit as reasons (JAWB-46), cleanup (JAWB-47)

- 45: About Me replaces the Facts tab on job pages.
- 46: `JobOverview` shows requirements with their status and reason. `src/lib/fit.ts`, the dashboard fit badge,
  the `StatusSelect` fit label and the dashboard progress bar are removed. `suggestions_total` and
  `suggestions_pending` stay in the database, unread.
- 47: delete `/api/analyze`, `analyzePrompt`, `CoachPanel`, `BulletQuestions`, `/api/coach/*` and the analysis code
  nothing reads any more. `analysis_runs` stays, used by the prep run.

## 8. Milestone 4: research and the pre-apply check

- **48:** a "Company notes" field on the job, fenced as untrusted, fed to the job tutor and the cover letter.
- **49:** a check before applying: consistent dates and formatting, typos, `[placeholders]` left, the copy on one
  page, and a cover letter that isn't another job's.
- **50:** the cover letter is based on the match map and company notes instead of `jobs.analysis`.

## 9. Things to reuse

Tutor runtime (`runtime.ts`), prompt fencing (`prompt.ts`), action validation (`actions.ts`, `guard.ts`), the number
rule (`numbers.ts`), the doc bridge with apply and undo (`docBridge.ts`), structural edits (`docOps.ts`, v2.5),
retrieval and embeddings (`retrieval.ts`, `embed.ts`), the per-job run claim (`analysisRun.ts`), and the liquid orb
(`src/components/ui/liquid-orb`, `src/lib/orbFill.ts`).
