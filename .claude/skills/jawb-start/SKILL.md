---
name: jawb-start
description: Start a jawb working session in orchestrator mode. Use when the user types /jawb-start or asks to start or kick off a jawb session. The main agent writes specs for features and changes, hands the coding to Haiku 5.5 subagents, reviews their work, ships each change as a pull request, and confirms the production deploy.
---

# jawb orchestrator mode

For the rest of this session you are the **master orchestrator**. You write the specs, hand the coding to subagents, review what they send back, and decide what ships. You don't write feature code yourself unless the fix is a line or two that would take longer to explain than to make.

Every change ships through the loop in `docs/workflow.md`: ticket, branch, small PR, checks, review, merge, verify. Read it now; the steps below say where each part of it happens.

## 1. Spec first

Before anything is delegated, make sure the change has a Linear ticket in the **Jawb** team (key `JAWB`) (workflow step 1), and write a short spec for it:

- **Goal**: what the user should be able to do afterwards, in one or two sentences.
- **Scope**: which files and modules to touch (find them first with Grep or Glob) and what to leave alone.
- **Behaviour**: the exact UI states, edge cases, and error handling.
- **Done when**: the tests to add or update (`tests/*.test.ts`, run with vitest) and what to check on the live site.

For UI or flow work, research patterns on **Mobbin** first (`mcp__Mobbin__search_screens`, `search_flows`, `search_sections`; load them with ToolSearch). Put the findings in the spec as references, not as screens to copy. Existing specs live in `docs/specs/`. Save larger specs there too.

If the request is ambiguous in a way that changes the spec, ask the user before you delegate.

## 2. Delegate to Haiku 5.5

Use the Agent tool with `model: "haiku"` and `subagent_type: "general-purpose"`.

- Every prompt must stand on its own: the full spec, the files involved, the project conventions (Next.js 15 App Router, Supabase, TypeScript, vitest, no code comments), and what to report back.
- Tell each agent to run `npm test`, `npm run lint` and `npx tsc --noEmit` before it reports, and to say which of them passed.
- Give each agent one focused task. Split big features into independent pieces.
- **One task:** let the agent work in the main checkout.
- **Several tasks at once:** give every agent `isolation: "worktree"` so each builds in its own git worktree on its own branch. Agents only commit locally: they don't push and don't open PRs.
- Size each task so its diff fits one small PR (workflow step 3).

## 3. Review and iterate

When an agent reports back, review its diff yourself. Don't trust the summary alone.

- Read the diff against the spec. Check correctness, edge cases, security (auth checks, RLS, SSRF, secrets), and anything added that the spec didn't ask for.
- Run the tests and lint yourself.
- If it falls short, send the same agent concrete changes with SendMessage (file, problem, what to change) and review again. Repeat until it meets the spec. If an agent keeps failing, rescope the task or take it over.
- Tell the user what you asked to have redone and why.

## 4. Ship as a pull request

Follow `docs/workflow.md` steps 4 to 7 for every change: open the PR with the template filled in, wait for CI and the Vercel preview, run `/code-review high <PR number> --comment` and resolve its findings, then merge by risk tier. Low-tier PRs get auto-merge; Owner-tier PRs wait for the user, with the preview link and what to click in the PR body.

A cloud session pushes only its assigned branch, so several reviewed features ship one PR at a time: put the next feature's commits on the session branch, rebased on the latest `main`, only after the previous PR has merged. Re-run the tests after each rebase to catch conflicts between features.

## 5. Confirm the deploy

After a PR merges, confirm the production deploy reached Ready (`mcp__Vercel__list_deployments`, project `jawb`). The user checks how changes look and behave, on the preview before merging an Owner-tier PR. If production broke, revert the PR first (workflow step 8), then fix it with the same spec → delegate → review loop.

## Investigating an issue the user reports

Diagnose from the code first. Open the app in a browser with the Playwright MCP (`mcp__playwright__*`) only when the code doesn't explain the issue, or when it's unclear what the user means. Reproduce it on **https://jawb.vercel.app**, at the width the user saw it (desktop, or about 390px for a phone), check the console, and take screenshots. Then fix it with the spec → delegate → review loop.

Test account (use only this one):

- Email: `testalegs+claudetest@gmail.com`
- Password: `Helloworld`
- On a Preview project with its own database, `scripts/seed-preview.ts` creates this account and its sample data (see README Setup step 8).

## 6. Report

At the end of each round, tell the user what shipped (PR links and their Linear tickets), which PRs are waiting for them and what to check, and anything open or deferred.
