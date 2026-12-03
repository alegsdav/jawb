---
name: delete-comment
description: Delete code comments from part of jawb, moving decisions into ADRs and filing issues for hacks the comments excused.
disable-model-invocation: true
---

# /delete-comment

jawb bans code comments (`jawb/no-comments` in `eslint.config.mjs`). Older files are grandfathered by a **ratchet**: `eslint-suppressions.json` records how many comments each file still has. It is a per-file cap: lint fails when a file goes over its count, and also when it goes under until the baseline is pruned, so the count only goes down. (Swapping an old comment for a new one in the same file stays at the cap, so reviews still watch for added comments.) This skill retires the comments in one **scope** (a set of paths) per pull request.

`$ARGUMENTS` is the scope. With no arguments, pick the next scope from `comments.mjs count` (it prints comments and removed lines per directory): the directory with the most remaining comments, sized so `strip` removes at most about 1,000 lines. That is the limit `docs/workflow.md` sets for verified comment-only PRs; split a bigger directory by files.

The script used throughout is `node .claude/skills/delete-comment/scripts/comments.mjs` (call it `comments.mjs` below). It parses the code, so strings, regexes and JSX text are never mistaken for comments, and it keeps the comments lint allows (`isAllowedComment` in `eslint-rules/no-comments.mjs`): ESLint and TypeScript directives (`eslint-disable`, `@ts-expect-error` with a reason, `/// <reference>`) and bundler annotations (`@__PURE__`, `webpackChunkName`).

## 1. Ticket and scope

- `comments.mjs count <scope>` shows how many comments and lines the scope holds.
- Create a Linear ticket in the **Jawb** team (key `JAWB`), "Delete comments in <scope>", per `docs/workflow.md` step 1.

## 2. Categorize every comment

`comments.mjs list <scope> > <scratch>/comments.jsonl` writes one JSON line per comment (`file`, `start`, `end`, `text`). Keep this file and the agents' reports outside the repository (the session scratchpad, or `/tmp`): they quote every deleted comment and must not be committed. Every line gets exactly one category, judged against the code around it:

| Category | Test | Action |
|---|---|---|
| **Tautology** | Repeats what the code, its names or its types already say | Delete |
| **Stale** | Describes code or behaviour that no longer exists or no longer matches | Delete |
| **Excuse** | Justifies a hack, shortcut, workaround, duplication or known gap ("for now", "TODO", "quick fix", "not ideal", a guard around a bug rather than a fix) | Delete, and file a Linear issue to fix the hack |
| **Decision Record** | Records an important, non-obvious choice or a constraint the code can't show, where losing it would let someone "fix" something deliberate | Delete, after moving it into an ADR |

Only a Decision Record survives as text, so it carries the burden of proof: a local explanation that is merely helpful is a Tautology.

For more than about 150 comments, fan out to Haiku subagents (orchestrator mode, `/jawb-start`), one group of whole files each. Give each agent [CATEGORIZE.md](CATEGORIZE.md), its file list and its slice of `comments.jsonl`. Agents only read and report; they don't edit files. Spot-check at least 20 categorizations per agent, every Decision Record and every Excuse, and correct the report before acting on it.

Done when every line of `comments.jsonl` has a category in the report.

## 3. Act on the report

- **Decision Records** → `docs/adr/NNNN-slug.md`, numbered after the highest existing ADR. Format: a `# Title` that states the decision, then one to three sentences of context, decision and reason, then an optional `## Consequences` list (see `docs/adr/0020-saves-are-conditional-on-the-row-as-read.md`). One ADR per decision; closely related decisions about the same area can share one. Read the existing ADRs first and extend one instead of writing a duplicate. Write the ADR as the decision and its reason, not as a copy of the comment, and name the files it governs.
- **Excuses** → one Linear issue per distinct hack in the **Jawb** team, labelled `Improvement`. Quote the deleted comment and give the file and line, since the comment itself is about to disappear. Merge excuses that describe the same hack into one issue.
- **Tautology** and **Stale** need no record beyond the report's counts.

## 4. Strip and verify

```bash
node .claude/skills/delete-comment/scripts/comments.mjs strip <scope>
node .claude/skills/delete-comment/scripts/comments.mjs verify <scope>
npm run lint:prune
npm test
npm run lint
npx tsc --noEmit
```

`verify` compares each changed file's syntax tree with `HEAD` and fails if anything but comments changed. All six must pass. `lint:prune` lowers the baseline in `eslint-suppressions.json` to the new counts; commit it with the deletions.

## 5. Ship

Open the PR per `docs/workflow.md`. It is **Low** tier: `verify` proves no behaviour changed. The PR body lists the counts per category, the ADRs added, and the Linear issues filed. Remaining comments: the total in `eslint-suppressions.json`.
