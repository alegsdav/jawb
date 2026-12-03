# Shipping workflow

Every change reaches `main` through a pull request, and `main` deploys to production. The loop is the one most product teams use:

**ticket → branch → small PR → checks → review → merge → verify**

This file is the single source of truth for how jawb ships. It applies to people and AI agents alike. `CLAUDE.md` points here, and `/jawb-start` (orchestrator mode) follows it.

## The loop

### 1. Ticket

Tickets live in Linear, in the **Jawb** team (key `JAWB`). A ticket says what is wrong or missing and what "done" looks like.

- One ticket per change a student would notice. A typo or a one-line fix can skip the ticket.
- A larger feature also gets a spec in `docs/specs/` (goal, files in scope, behaviour, tests), linked from the ticket.
- A feature too big for one PR becomes several tickets, one per PR.

### 2. Branch

- **Local**: one branch per ticket, off the latest `main`, named `<type>/JAWB-<n>-<slug>`. For example, `fix/JAWB-12-pdf-margins`. Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`.
- **Claude Code cloud session**: the session can push only to the one branch it was assigned (`claude/...`). It cannot push to `main` or delete branches. So a cloud session has one open PR at a time. After that PR merges, restart the branch from the latest `main` before the next change:

  ```bash
  git fetch --prune origin && git checkout -B <branch> --no-track origin/main && git push --force-with-lease -u origin <branch>
  ```

### 3. Build

- **Small PRs.** One PR is one change. Aim for under about 400 changed lines, not counting tests and lockfiles. Split anything bigger into PRs that each leave `main` working.
- One exception: a `/delete-comment` PR may remove up to about 1,000 lines, because it only deletes comments and `comments.mjs verify` proves the code is unchanged.
- Tests come with the change. Put them in `tests/` (Vitest).
- Before pushing, run all three and see them pass:

  ```bash
  npm test
  npm run lint
  npx tsc --noEmit
  ```

- If the change deletes a grandfathered comment, `npm run lint` fails until `npm run lint:prune` lowers its count. Commit the updated `eslint-suppressions.json` with the change.
- Follow the conventions and guardrails in `README.md`: server-only code, secrets, RLS, the AI budget, the job-link fetcher, and migrations.

### 4. Open the PR

- **Title**: `JAWB-<n>: <imperative summary>`, for example `JAWB-12: Keep PDF margins when importing Word files`. The title becomes the commit message on `main` (squash merge), and the ticket number links it to Linear.
- **Body**: fill in `.github/pull_request_template.md`: what, why, how it was tested, screenshots for UI changes, and the risk tier.
- A cloud session opens PRs through the REST API:

  ```bash
  gh api repos/alegsdav/jawb/pulls -f title="JAWB-12: ..." -f head="<branch>" -f base=main -F body=@pr-body.md
  ```

### 5. Checks

Two automatic checks run on every PR. Both must be green before it merges.

- **CI** (`.github/workflows/ci.yml`): tests, lint and type check.
- **Vercel preview**: builds the PR to its own URL. The URL appears on the PR. Previews are behind Vercel login, and a cloud session's network doesn't allow preview hosts, so agents can't click through a preview in a browser. They can fetch a preview page's HTML with the Vercel MCP tool `web_fetch_vercel_url` for a quick check. The owner clicks through previews; after the merge, agents confirm the production deploy (step 8).

Previews use whatever the Preview environment variables point at. Until Preview has its own Supabase project and Gemini key, a preview runs unmerged code against the production database and AI quota. So the owner checks previews signed in as the test account, not their own, and a PR that writes or deletes data is Owner tier.

A red check is fixed on the same branch, never skipped or disabled.

### 6. Review

- Run Claude Code's built-in review on the PR and post its findings as PR comments: `/code-review high <PR number> --comment`.
- A `/delete-comment` PR skips `/code-review`: it only deletes comments, and `comments.mjs verify` proves no code changed. The orchestrator's spot-check of the categorization is its review.
- Fix every finding that is right (push to the same branch) and reply to the ones that are wrong, saying why. Re-run the review until it comes back clean.
- In orchestrator mode the orchestrator also reviews each subagent's diff before the PR opens. `/code-review` is the second, independent pass.

### 7. Merge

Merges are **squash merges**, so each PR is one commit on `main`. Who merges depends on the PR's risk tier.

| Tier | What it covers | Who merges |
|---|---|---|
| **Low** | Fixes and refactors whose result doesn't show on screen, tests, docs, tooling | Auto-merge, turned on after the review is clean; it lands once CI and the preview are green |
| **Owner** | Anything that changes what a student sees, fixes and copy included, new features or flows, auth and invites, RLS or any migration, AI prompts or budgets and limits, deleting or rewriting student data, new dependencies, security headers | The owner, after clicking through the preview |

When unsure, it is an **Owner** PR.

- **Low**: once the review is clean, turn on auto-merge. It lands the PR as soon as the required checks (`checks` and the Vercel preview) pass. A person uses **Enable auto-merge** on the PR page. A cloud session uses its proxy endpoint, which is not part of GitHub's API:

  ```bash
  gh api -X PUT repos/alegsdav/jawb/pulls/<n>/ccr/auto_merge -f merge_method=squash
  ```

  If the checks have already passed, GitHub refuses auto-merge because there is nothing to wait for. Squash-merge directly instead: **Squash and merge** on the PR page, or `gh api -X PUT repos/alegsdav/jawb/pulls/<n>/merge -f merge_method=squash`.

- **Owner**: add a short "Owner check" section to the PR body with the preview link and the two or three things to click. Then tell the owner the PR is waiting. The owner merges with **Squash and merge**.
- A PR with a migration: the owner runs the new file from `supabase/migrations/` in the Supabase SQL editor before merging. Vercel does not run migrations.

### 8. Verify

After the merge, confirm the production deploy of `main` (Vercel project `jawb`) reached Ready. The owner checks how a change looks and behaves, on the preview before merging an Owner-tier PR.

Agents don't run routine browser tests. Browser testing (Playwright, with the test account in `.claude/skills/jawb-start/SKILL.md`) is for investigating an issue the owner reports: when the code alone doesn't explain it, or when it's unclear what the owner means. Reproduce it in the browser first, then fix it through this loop.

**If production breaks, revert first and fix after.** The PR page has a **Revert** button, which opens a revert PR that merges like any other.

### 9. Close out

- The Linear ticket moves to Done. Linear's GitHub integration does this when the PR merges.
- A cloud session restarts its branch from `main` (step 2) before the next change.

## Commit authorship

Commits are authored by the owner, **Alexander Davis**, with a `Co-Authored-By: Claude` line when Claude wrote the change. The `jawb` cloud environment's setup script sets the author in each new session. Before the first commit in a session, `git var GIT_AUTHOR_IDENT` must show `Alexander Davis <121138684+alegsdav@users.noreply.github.com>`. If it shows anyone else, set it in the checkout:

```bash
git config user.name "Alexander Davis" && git config user.email "121138684+alegsdav@users.noreply.github.com"
```

## One-time setup (owner)

These live in GitHub, Linear and Vercel settings, which a cloud session cannot change.

- [ ] **GitHub → Settings → General → Pull Requests**: allow squash merging only (default commit message: pull request title), turn on *Allow auto-merge*, and turn on *Automatically delete head branches*.
- [ ] **GitHub → Settings → Rules → Rulesets**: a ruleset for `main` that requires a pull request (0 approvals, since one person cannot approve their own PR), requires the `checks` status check and the Vercel preview check (pick both from the list once they have run on a PR), and blocks force pushes and deletion.
- [ ] **Linear**: create the **Jawb** team (key `JAWB`), then add the GitHub integration (Linear → Settings → Integrations → GitHub) so PRs link to tickets and close them on merge.
- [ ] **Vercel**: Project `jawb` → Settings → Environment Variables. Every variable the app needs must also be set for **Preview**, or preview builds fail or cannot sign in. Later, point Preview at a separate Supabase project and Gemini key so previews stop touching production data (see step 5).
