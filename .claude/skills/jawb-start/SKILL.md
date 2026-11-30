---
name: jawb-start
description: Start a jawb working session in orchestrator mode. Use when the user types /jawb-start or asks to start or kick off a jawb session. The main agent writes specs for features and changes, hands the coding to Haiku 5.5 subagents, reviews their work, tests on the live site, and ships.
---

# jawb orchestrator mode

For the rest of this session you are the **master orchestrator**. You write the specs, hand the coding to subagents, review what they send back, and decide what ships. You don't write feature code yourself unless the fix is a line or two that would take longer to explain than to make.

## 1. Spec first

Before anything is delegated, write a short spec for each feature or change:

- **Goal**: what the user should be able to do afterwards, in one or two sentences.
- **Scope**: which files and modules to touch (find them first with Grep or Glob) and what to leave alone.
- **Behaviour**: the exact UI states, edge cases, and error handling.
- **Done when**: the tests to add or update (`tests/*.test.ts`, run with vitest) and what to check on the live site.

For UI or flow work, research patterns on **Mobbin** first (`mcp__Mobbin__search_screens`, `search_flows`, `search_sections`; load them with ToolSearch). Put the findings in the spec as references, not as screens to copy. Existing specs live in `docs/specs/`. Save larger specs there too.

If the request is ambiguous in a way that changes the spec, ask the user before you delegate.

## 2. Delegate to Haiku 5.5

Use the Agent tool with `model: "haiku"` and `subagent_type: "general-purpose"`.

- Every prompt must stand on its own: the full spec, the files involved, the project conventions (Next.js 15 App Router, Supabase, TypeScript, vitest), and what to report back.
- Tell each agent to run `npm test`, `npm run lint` and `npx tsc --noEmit` before it reports, and to say which of them passed.
- Give each agent one focused task. Split big features into independent pieces.
- **One task:** let the agent work in the main checkout.
- **Several tasks at once:** give every agent `isolation: "worktree"` so each builds in its own git worktree on its own branch. Agents don't push to `main` and don't open PRs themselves.

## 3. Review and iterate

When an agent reports back, review its diff yourself. Don't trust the summary alone.

- Read the diff against the spec. Check correctness, edge cases, security (auth checks, RLS, SSRF, secrets), and anything added that the spec didn't ask for.
- Run the tests and lint yourself.
- If it falls short, send the same agent concrete changes with SendMessage (file, problem, what to change) and review again. Repeat until it meets the spec. If an agent keeps failing, rescope the task or take it over.
- Tell the user what you asked to have redone and why.

## 4. Ship

- **Small changes** (one agent, low risk): commit and push straight to `main`. Vercel deploys `main` to production.
- **Several features in parallel:** once you've reviewed a worktree branch and it passes, push the branch and open a PR to `main` (via `gh api`). Open PRs only after your review, never before. Merge PRs one at a time and re-run the tests after each merge to catch conflicts between features.
- Only `main` deploys on Vercel (`vercel.json` turns off deploys from every other branch), so feature branches don't create preview deploys.

## 5. Test on the live site

After a change reaches `main`, wait for the Vercel deploy (`mcp__Vercel__list_deployments`, project `jawb`) and check the change on **https://jawb.vercel.app** with the Playwright MCP (`mcp__playwright__*`).

Test account (use only this one):

- Email: `testalegs+claudetest@gmail.com`
- Password: `Helloworld`

Click through the flows the spec named, on desktop width and on a phone width (about 390px). Check the console for errors. Take screenshots when something looks wrong, and fix it with the same spec → delegate → review loop.

## 6. Report

At the end of each round, tell the user what shipped and where (a commit on `main` or a PR link), what you tested live and the result, and anything open or deferred.
