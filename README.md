# Jawb

Jawb is a web app for college students applying to internships and jobs. Each student keeps one master resume. For each posting, the app makes a tailored copy with AI suggestions the student accepts or rejects, and tracks the application through to an offer. The Resume Tutor, a chat on the master resume, helps build that resume from the student's own history.

It is invite-only: the owner creates invite codes and sends them to the students who should get in.

Production: https://jawb.vercel.app. What the app does, screen by screen: [docs/features.md](docs/features.md).

## Quick start

You need Node 22.19 or newer (`undici` requires it), npm, a Supabase project and a Gemini API key. The Setup section explains how to get the database and keys ready.

```bash
npm install
cp .env.example .env.local     # then fill in the values (see Environment variables)
npm run dev                    # http://localhost:3000
```

The app will not sign anyone in until the Supabase project, its migrations and the auth redirect URLs are set up. See [Setup](#setup).

## Tech stack

Versions come from `package.json`.

| Area | What it is used for | Version |
|---|---|---|
| Framework | Next.js, App Router | `next` 15.5.29 |
| UI | React and React DOM | 19.1.2 |
| Language | TypeScript, strict mode | `typescript` ^5 |
| Styling | Tailwind CSS v4 via `@tailwindcss/postcss` | `tailwindcss` ^4 |
| Database and auth | Supabase: Postgres, row-level security (RLS), email and password auth, pgvector | `@supabase/supabase-js` ^2.119.0, `@supabase/ssr` ^0.12.7 |
| AI, most routes | Gemini `generateContent` REST API, called with `fetch` (`src/lib/gemini.ts`) | no SDK |
| AI, Resume Tutor | Vercel AI SDK with the Google provider and React hooks | `ai` 7.0.173, `@ai-sdk/google` 4.0.121, `@ai-sdk/react` 4.0.177 |
| Resume editor | TipTap on ProseMirror | `@tiptap/*` 3.32.2 |
| Animation | The sliding tab chips (`src/components/ui/tab-chips.tsx`), imported from `motion/react` | `motion` 14.14.0 |
| PDF output | `@react-pdf/renderer` | ^4.9.0 |
| PDF input | `pdfjs-dist`, run on the server | 6.4.299 |
| DOCX input | Word XML parsed by hand from the zip (`fflate`, `src/lib/import/docxToDoc.ts`) | `fflate` 0.8.3 |
| Job-link fetching | undici `fetch` with an `Agent` that connects only to public addresses (`src/lib/fetch-job.ts`) | `undici` ^8.14.0 |
| Schemas | `zod` | 4.6.7 |
| Tests | Vitest, node environment | `vitest` ^4.1.12 |
| Lint | ESLint 9 with `eslint-config-next` | `eslint` ^9, `eslint-config-next` 15.5.29 |
| Hosting | Vercel | n/a |

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Next.js dev server on http://localhost:3000 |
| `npm run build` | ESLint with the comment baseline, then `next build` ([ADR 0002](docs/adr/0002-lint-in-ci-not-next-build.md)) |
| `npm start` | Serves the production build (run `npm run build` first) |
| `npm test` | Vitest, the deterministic suite. Needs no Supabase or Gemini access |
| `npm run lint` | ESLint (`eslint.config.mjs`), with the comment baseline in `eslint-suppressions.json` |
| `npm run lint:prune` | Lowers the comment baseline after comments are deleted |
| `npx tsc --noEmit` | Type check |
| `npm run eval:tutor` | Live tutor evals. Needs `GEMINI_API_KEY`. Without it, every case is skipped |
| `npm run eval:setup` | Live setup evals for the posting breakdown and match map. Needs `GEMINI_API_KEY`. Without it, every case is skipped. See `tests/setup-evals/README.md` |
| `node --env-file=.env.local scripts/create-invite.ts ...` | Creates an invite code. See Setup, step 7 |
| `node --env-file=.env.local scripts/ai-cost.ts [days] [turnsPerJob]` | Prints AI cost per action and per tailored job over the last N days (default 30). Pass `turnsPerJob` to estimate the job tutor's cost when there are no job-page messages yet. Read-only |
| `node scripts/copy-fonts.mjs` | Copies web fonts into `public/fonts`. Run it after upgrading `@fontsource/*` or `computer-modern` |

## Project layout

| Path | What is there |
|---|---|
| `src/app/(app)/` | Signed-in pages, inside the app shell. `page.tsx` is the dashboard at `/`. `resume/` is the master resume and its tutor. `jobs/[id]/` is one job: its tailored copy, job tutor and letter. `account/` is account settings and AI usage |
| `src/app/api/` | Route handlers: `cover-letter`, `export`, `intake`, `jobs/[id]/` (`prep`, `research`), `parse-resume`, `tutor/` (`choice`, `facts/[id]/undo`, `memory`, `message`, `onboard`, `react`, `thread`) and `usage` |
| `src/app/login`, `signup`, `auth/callback` | Sign-in and invite sign-up pages, and the auth callback route |
| `src/app/dev/` | Dev-only previews of the tutor and About Me on fixtures. They return 404 when `NODE_ENV` is `production` |
| `src/components/` | UI. `tutor/` (the tutor pane, chat and cards), `dashboard/`, `job/` and `ui/` |
| `src/lib/` | Logic shared by pages and routes. Notable files: `aiBudget.ts` (AI limits), `gemini.ts` (Gemini REST call), `fetch-job.ts` (job-link fetch and private-address guard), `db.ts` (error messages and migration fallbacks), `analysis.ts` (the AI's normalization and the number guard) and `tailor.ts` (the job's tailored copy). Subfolders: `doc/` (resume document model), `import/` (PDF and DOCX import), `tutor/` (tutor runtime, memory, actions) and `supabase/` (clients and allow-list) |
| `src/middleware.ts` | Checks the session on every request except static assets, fonts and the public pages (login, signup, auth), and applies the allow-list |
| `supabase/migrations/` | SQL files `0001` to `0020`. See Setup |
| `scripts/` | `create-invite.ts` (invite codes), `ai-cost.ts` (AI cost report) and `copy-fonts.mjs` |
| `tests/` | Vitest suites (`*.test.ts`), `server-only-stub.ts`, `tutor-evals/` (the tutor evals) and `setup-evals/` (the setup evals) |
| `docs/specs/` | Build specs for larger features: the Resume Tutor (v1 to v2.5) and tailoring v3, the job tutor |
| `docs/privacy/` | Draft privacy text, for example for suggestion-choice logging |
| `docs/features.md` | The full feature list |
| `docs/workflow.md` | How changes ship: tickets, pull requests, checks, review, merge rules and verification |
| `docs/adr/` | Architecture decision records: decisions someone could unknowingly undo |
| `.claude/skills/` | Project skills for AI agents: `jawb-start`, `frontend-design`, `delete-comment` |
| `eslint-rules/` | The local `jawb/no-comments` rule |
| `.mcp.json` | The Playwright MCP server, for agents reproducing a reported issue in a browser |
| `.github/` | CI workflow (`workflows/ci.yml`) and the pull request template |
| `CLAUDE.md` | Read first by Claude Code sessions. Points to `docs/workflow.md` |
| `next.config.ts` | Security headers. Keeps `pdfjs-dist` out of the server bundle |

## Setup

1. **Supabase**: create a project. In the SQL editor, run the files in `supabase/migrations/` in order, starting with `0001_init.sql`. If the app was set up before, run only the files you have not run yet. Every file is safe to re-run except `0001`. Each file's header comment says what it does.

   | File | What it adds | What happens without it |
   |---|---|---|
   | `0001_init.sql` | Tables `resumes`, `jobs` and `bullets`, RLS policies and `updated_at` triggers. Not safe to re-run | Nothing works. Run it first |
   | `0002_deadlines_snapshots.sql` | `jobs.deadline`, the `submitted_*` snapshot columns and a deadline index. Marks `bullets` as deprecated | Deadlines and submitted snapshots are not saved. The app leaves these columns out of its queries |
   | `0003_reached_interview.sql` | `jobs.reached_interview`, which remembers that an application reached the interview even if it later ended in Rejected | The flag is not stored. The app leaves the column out of its queries |
   | `0004_invites_usage.sql` | `invite_codes`, `signup_attempts`, `ai_usage`, and the functions `redeem_invite`, `release_invite`, `reserve_ai_call` and `finish_ai_call` | Sign-up with an invite code fails with a setup message. AI limits are off, and the server log says so. Tutor calls need `0013` and answer 503 without it |
   | `0005_facts.sql` | The `facts` table. Copies the master resume's old facts list into it. Keeps linked facts in step with their bullets | Facts cannot be saved ("Database update needed"). The AI uses the master's old facts list |
   | `0006_progress.sql` | `jobs.suggestions_total` and `jobs.suggestions_pending`. The app no longer reads them | Nothing |
   | `0007_ai_quotas.sql` | The `ai_quotas` table and admin functions for setting a student's AI limits | Nothing the app needs. `0008` works with or without it. `0008` drops the admin functions, so running `0007` after `0008` brings them back: re-run `0008` after it |
   | `0008_ai_quota_counters.sql` | Editable per-student limits in `ai_quotas` (`heavy_*` and `light_*` columns, with refill windows). Replaces `reserve_ai_call` and `finish_ai_call` | Limits use the `0004` rolling count and the `AI_*` environment values. You cannot edit a student's limits in the Table Editor |
   | `0009_job_nav.sql` | The `job_nav` table for pinned and recently visited jobs, synced across devices. Adds `record_job_visit` and `set_job_pinned` | Required. Without it, pins and recent order stay on this device only and never sync to the account |
   | `0010_cached_tokens.sql` | `ai_usage.cached_tokens` and a `p_cached` argument to `finish_ai_call` | Required. `finish_ai_call` fails, so usage rows stay pending, token counts are not recorded, and failed AI calls still count against the student's limits |
   | `0011_master_analysis.sql` | `resumes.analysis`, the column the retired one-time master review wrote to | Nothing. The app no longer reads or writes the column, so it can stay as it is |
   | `0012_tutor.sql` | Tutor memory: `experiences`, `experience_bullets`, `tutor_profile` and `tutor_messages`. Facts gain `experience_id`, `message_id` and an `embedding` (`halfvec(768)`, HNSW index). Needs pgvector 0.7 or newer | Required. Tutor routes answer 503 with "Run supabase/migrations/0012_tutor.sql first.", and facts can't be read or saved, so analyses and cover letters fail too |
   | `0013_tutor_v2.sql` | Tutor nudge state, tutor limits (`ai_quotas.tutor_hour_limit` and `tutor_day_limit`), `reserve_tutor_call`, and the anonymous `suggestion_choices` table. Run it after `0004`, `0008` and `0012` | Required. Tutor messages are refused with 503 because `reserve_tutor_call` is missing. The usage meter has no tutor line |
   | `0014_analysis_runs.sql` | Records a job analysis that is running (`analysis_runs`), so another tab or device waits for it instead of starting a second, paid run | Recommended. Without it, the job page sees no running analysis, so reopening a job mid-run starts a second, paid one |
   | `0015_fact_sources.sql` | `facts.source_label`, the name of the document a fact came from, and the `material` source. Facts from a shared document keep their document's name | Required. Every facts read and every new fact selects or writes `source_label`, so About Me, the tutor, analyses and cover letters fail without it |
   | `0016_analysis_run_failures.sql` | Records a failed job analysis on its `analysis_runs` row instead of deleting it. For 3 minutes, other tabs and devices and the automatic first analysis show that error instead of starting a paid retry | Required. The page calls the new claim and status functions, so without it every claim reads as unknown and the page runs its analysis without waiting for another tab or device, losing 0014's protection too. Don't re-run 0014 after 0016: it brings back the old 3-argument claim function, which makes claim calls ambiguous |
   | `0017_job_tailoring.sql` | The `job_tailoring` table: each job's posting breakdown, match map and job tutor summary, with RLS | The job tutor's prep run answers 503 with "Run supabase/migrations/0017_job_tailoring.sql first." The rest of the job page keeps working |
   | `0018_job_tutor.sql` | `tutor_messages.job_id`, so a tutor thread can belong to a job, an index, and a chat policy that ties a job thread to the student's own job | Required. The master tutor filters on `job_id`, so without it the tutor can't load its conversation |
   | `0019_job_research.sql` | `jobs.research`, the optional company research on a job (the careers page link, pasted text, notes on people in the role, and the phrases and values pulled out of them) | Optional. The Posting tab's research section isn't saved, and its "Pull out their language" button answers 503. The rest of the job page keeps working |
   | `0020_job_name.sql` | `jobs.name`, the job's own name, edited in the job page's top bar and the sidebar's rename. It replaces the generated "Company – Job title" label when set | Renames don't save, and the generated label shows. The rest of the job page keeps working |

2. **Auth redirect URLs**: under Authentication → URL Configuration, set the Site URL to your deployed URL
   (e.g. `https://your-app.vercel.app`) and add `https://your-app.vercel.app/**` and `http://localhost:3000/**`
   to the Redirect URLs. Sign-in is email + password. Magic links from older emails still return to `/auth/callback`, which these patterns cover; the login page no longer offers to send new ones.
3. **Gemini key**: create one at https://aistudio.google.com/apikey.
4. **Environment variables**: copy `.env.example` to `.env.local` for local development. Add the same keys in Vercel → Project → Settings → Environment Variables. See Environment variables below.
5. **Install and run**: `npm install && npm run dev`.
6. **Keep sign-ups off (required)**: go to Supabase → Authentication → Sign In / Providers and turn off "Allow new
   users to sign up". The anon key is public, so with sign-ups on anyone could create an account in your project.
   Students get accounts through `/signup` with an invite code instead (the server creates them with the service-role
   key, which isn't affected by that switch). Create your own account in Supabase → Authentication → Users → Add user
   and put your email on `ALLOWED_EMAILS`.
7. **Invite students**: create a code and send it (or the link `/signup?code=…`):

   ```bash
   node --env-file=.env.local scripts/create-invite.ts single - 14 "For Alex"
   ```

   ```bash
   node --env-file=.env.local scripts/create-invite.ts reusable 30 7 "CS club, fall cohort"
   ```

   Arguments: `single` or `reusable`, max uses (`-` for the default: 1 for single, 25 for reusable), days until it
   expires (`-` = never), and a note for yourself. It prints the code. Node 22.18+ runs the TypeScript file directly
   (older Node: add `--experimental-strip-types`). To look at or revoke codes, use the `invite_codes` table in Supabase
   (set `max_uses` to `uses` to stop a code).

**Who can use the app**: accounts created with an invite code (`app_metadata.invited`, read from the session on every
request with no database call) and emails on `ALLOWED_EMAILS`. Everyone else is signed out with "That account isn't
allowed to use this app". An empty `ALLOWED_EMAILS` does not let every account in, so put the owner's email there (or set `invited: true` in that user's app metadata).

## Environment variables

Set these in `.env.local` for local development and in Vercel for production. `.env.example` lists the base keys. The tutor tuning variables below are optional and not in it.

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable / anon key. Safe in the browser, because RLS protects the data |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only (Supabase → Project Settings → API → service_role / secret key). Used only to redeem invite codes, throttle sign-ups, create invited accounts, write opt-in suggestion choices ([ADR 0011](docs/adr/0011-suggestion-choice-logging-is-decided-on-the-server.md)), and read the usage log for the AI cost report (`scripts/ai-cost.ts`). Never prefix it with `NEXT_PUBLIC_` |
| `ALLOWED_EMAILS` | Comma-separated emails allowed in without an invite (for example, the owner's account, made before invites). Invited accounts don't need to be listed |
| `GEMINI_API_KEY` | Server only. Never commit it |
| `GEMINI_MODEL` | Optional. Defaults to `gemini-4-hydrogen` |
| `AI_HEAVY_PER_DAY` | Optional, default `10`. Resume imports and the tutor's first review of your master resume per student per rolling 24 hours. Used as the fallback until migration 0008 |
| `AI_LIGHT_PER_HOUR` | Optional, default `120`. Job prep, company research, fact extraction, cover letters, posting details and the job tutor's first message per student per rolling 60 minutes. Used as the fallback until migration 0008 |

Optional tutor tuning. Defaults live in `src/lib/tutor/config.ts` (the thinking budget in `src/lib/tutor/runtime.ts`). A bad value falls back to the default.

| Variable | Default | Notes |
|---|---|---|
| `TUTOR_HOUR_LIMIT` / `TUTOR_DAY_LIMIT` | `60` / `300` | Tutor messages per rolling hour and per 24 hours. A student's own values in `ai_quotas` take precedence |
| `TUTOR_THINKING_BUDGET` | `512` | Thinking budget for tutor chat turns |
| `TUTOR_PREF_LOGGING` | off | Set to `on` to allow suggestion-choice rows. Each row is also written only with the student's consent. See `docs/privacy/suggestion-logging.md` (draft) |
| `TUTOR_NUDGE_ON_INTERVAL_MS` / `TUTOR_NUDGE_LOW_INTERVAL_MS` | 10 minutes / 24 hours | Minimum time between tutor nudges, for the "on" and "low" levels |
| `TUTOR_CHECKIN_DAYS` | `90` | Days without a change to the master resume, About Me, or their bullets before the tutor asks what's new |
| `TUTOR_EDIT_IDLE_MS` | `10000` | How long an entry must sit idle after an edit before the tutor re-checks it |
| `TUTOR_MATERIAL_MIN_WORDS` | `3` | Fewest changed words that count as a material bullet edit |
| `TUTOR_AUTOLINK_HIGH_COSINE` / `TUTOR_AUTOLINK_MEDIUM_COSINE` | `0.85` / `0.7` | Similarity thresholds for linking a new fact to an experience |
| `TUTOR_RETRIEVAL_TOKEN_BUDGET` / `TUTOR_RETRIEVAL_TOP_K` | `20000` / `40` | Memory size before retrieval replaces the full memory, and how many similar facts it keeps |

## Testing

`npm test` runs Vitest (`vitest run`) over `tests/**/*.test.ts` and `src/**/*.test.ts`, in the node environment. `server-only` is aliased to `tests/server-only-stub.ts`, so server modules load in tests. The suite needs no Supabase or Gemini access.

The tests cover:

- **Resume and document model**: normalization, id reconciliation, the document model and outline, PDF and DOCX import, PDF output, tab stops, fonts and page setup.
- **Jobs and dashboard**: job-link fetching (timeouts, size cap, invalid links, the private-address guard), adding jobs, status changes and the duplicate check, outcome stats, sorting, sidebar search, and the job write queue.
- **AI routes and limits**: the budget (the cap, parallel reservations, failed calls, heavy and light windows), the quota functions, fact extraction and the number honesty guard.
- **Auth and invites**: invite codes, the sign-up throttle, the allow-list in middleware and API routes, and auth error messages.
- **Resume Tutor**: memory and facts, the About Me tree, tutor actions and their guard, the document bridge, the runtime, nudges, retrieval, and the tutor routes.

The tutor's deterministic suite lives in `tests/tutor-evals/*.test.ts`. It runs with `npm test`, using a scripted model.

The live tutor evals (`tests/tutor-evals/*.eval.ts`) run with `npm run eval:tutor`. They play scripted student conversations through the tutor with Gemini, and a Gemini judge scores the replies. They need `GEMINI_API_KEY`, and they are not part of `npm test`. `tests/tutor-evals/README.md` has notes on each file.

The live setup evals (`tests/setup-evals/*.eval.ts`, `npm run eval:setup`) play twelve made-up postings and students through the posting breakdown and the match map, then score the output against hand-written answers. Their fixture checks and scorers run in `npm test`. `tests/setup-evals/README.md` explains each score.

Before committing, run:

```bash
npm test
npm run lint
npx tsc --noEmit
```

CI (`.github/workflows/ci.yml`) runs the same three on every pull request and on `main`.

## Deploying

- The Vercel project is `jawb`. Production is https://jawb.vercel.app.
- A merge to `main` deploys to production. Every other branch, and so every pull request, gets a preview deployment at its own URL. Preview deployments need the environment variables set for the Preview environment too.
- Changes reach `main` only through pull requests. The full flow is in [docs/workflow.md](docs/workflow.md).
- Environment variables live in Vercel → Project → Settings → Environment Variables.
- Vercel does not run migrations. Run new files in `supabase/migrations/` in the Supabase SQL editor yourself, before or with the deploy that needs them. Migrations 0009, 0010, 0012, 0013, 0015 and 0018 are required ([ADR 0024](docs/adr/0024-migrations-0009-to-0013-are-required.md)). The table in Setup says what happens without each one.

## Conventions and guardrails

These apply to people and AI agents alike.

- **No code comments** (`jawb/no-comments`, [ADR 0001](docs/adr/0001-no-code-comments.md)). Say it with names, types and tests; record a decision someone could unknowingly undo as an ADR in `docs/adr/`. Older comments are grandfathered per file in `eslint-suppressions.json`: lint fails on a comment in a file with no baseline, or when a file goes over its count. A comment swapped for an old one in the same file stays at the count, so review still checks for added comments. Lint also fails when a file goes *under* its count, so any change that deletes an old comment (a refactor that removes a function with its JSDoc counts) runs `npm run lint:prune` and commits `eslint-suppressions.json`. `/delete-comment` retires the rest a slice at a time, keeping the Decision Records in place for now.
- **Server-only code**: modules that must never reach the browser start with `import "server-only";`. Examples are `src/lib/gemini.ts`, `src/lib/aiBudget.ts`, `src/lib/fetch-job.ts`, `src/lib/supabase/admin.ts` and the tutor runtime. Keep that line on any new server module.
- **Secrets**: `SUPABASE_SERVICE_ROLE_KEY` and `GEMINI_API_KEY` are server only. Never prefix either with `NEXT_PUBLIC_`, and never log them or send them to the browser. Only `NEXT_PUBLIC_SUPABASE_URL` and the anon key are public. Never commit `.env*` files (only `.env.example` is tracked).
- **Row-level security**: user tables have RLS policies that match `auth.uid()`, so students can only read and write their own rows. Tables that only the server writes, such as `invite_codes`, `signup_attempts`, `ai_usage` and `suggestion_choices`, have no client write policies. A new table needs RLS enabled and policies in its migration.
- **AI calls go through the budget**: every route that calls Gemini runs inside `withAiBudget` (`src/lib/aiBudget.ts`). It reserves the call with `reserve_ai_call` (or `reserve_tutor_call` for the tutor) and records the result with `finish_ai_call`. A failed call is not counted. Do not call Gemini from a route without it.
- **Job links**: fetch a posting only through `fetchJobFromUrl` in `src/lib/fetch-job.ts` (a company page for research goes through `fetchPageFromUrl`, which shares its guarded path but skips the posting checks). It runs `assertPublicUrl`, which refuses private, loopback and link-local addresses, connects through `publicAgent` so the socket uses the same checked lookup ([ADR 0023](docs/adr/0023-job-links-connect-only-to-checked-addresses.md)), and applies a timeout and a size cap. Do not add a second fetch path.
- **Migrations**: add a new numbered file in `supabase/migrations/` and never edit an old one. Write it to be additive and safe to re-run (`if not exists`, `create or replace`). Start its header with what it adds and what the app does without it. When the app reads a column that a migration adds, list it in `OPTIONAL_JOB_COLUMNS` (`src/lib/db.ts`), so the page still works before the migration runs. Some screens show "Database update needed" when a table or column they need is missing.
- **Specs**: write a spec in `docs/specs/` before building a larger feature. The spec states the goal, the files in scope, the behaviour and the tests.
- **Tests**: put tests for new logic in `tests/`. Run `npm test`, `npm run lint` and `npx tsc --noEmit` before committing.
- **Tutor numbers**: the tutor's rules about numbers live in `src/lib/tutor/numbers.ts`. The server guard and the document bridge use the same code, so keep it in one place.
- **Dev previews**: anything under `src/app/dev/` must keep its `NODE_ENV` check, so fixtures never reach production.
- **Security headers**: `next.config.ts` sends `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` (the app cannot be framed), `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, and a `Permissions-Policy` that turns off camera, microphone, location and similar APIs. There is deliberately no script CSP, because Next's inline scripts would need nonces.

## Working with AI agents

- Read Quick start, Commands, Project layout and Conventions first.
- [docs/workflow.md](docs/workflow.md) is how every change ships: ticket, branch, small PR, checks, review, merge by risk tier, verify. `CLAUDE.md` points agents to it.
- `.claude/skills/jawb-start/SKILL.md` defines the `/jawb-start` orchestrator workflow. The main agent writes a spec for each change, hands the coding to subagents, reviews their diffs, ships each change as a pull request and confirms the production deploy.
- `.claude/skills/frontend-design/SKILL.md` covers visual design for new or reworked UI.
- `.claude/skills/delete-comment/SKILL.md` defines `/delete-comment`: retire the grandfathered comments in part of the code that repeat it, are stale or excuse a hack (filing issues for the hacks worth fixing), and keep the Decision Records in place.
- `.mcp.json` starts the Playwright MCP server, which is enabled in `.claude/settings.json`. Agents use it only to reproduce an issue the owner reports (see `docs/workflow.md`, step 8).
- `.claude/settings.json` lets agents read Linear and create or edit tickets, projects, milestones, comments and documents without a permission prompt. Deleting, archiving or retiring anything in Linear still asks.
- Agent worktrees under `.claude/worktrees/` are gitignored.

## Features

- **Dashboard**: follow-ups and deadlines that need attention, jobs in progress with tailoring progress, and every application with filters, sorting and outcome stats.
- **Master resume**: a document editor, and facts the AI uses so it doesn't ask again.
- **Resume Tutor**: a chat on the master resume that asks about the student's experiences, keeps an About Me list of facts, and can edit the resume directly.
- **Job page**: a tailored copy of the master resume, a fit check against the posting with its reasons, a job tutor that suggests edits, a cover letter, and the posting details.
- **Sidebar**: pinned and recently visited jobs, synced across devices.
- **Import and export**: upload a resume as PDF or DOCX, export a one-page PDF, copy plain text, and download a JSON backup of your data.
- **Invites and AI limits**: invite-only sign-up with a throttle, and per-student AI limits you can edit in Supabase.

The full list, screen by screen, is in [docs/features.md](docs/features.md).
