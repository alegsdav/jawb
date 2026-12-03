---
name: delete-comment
description: Delete the grandfathered code comments in part of jawb that repeat the code, have gone stale, or excuse a hack, filing tickets for the hacks worth fixing. Decision Records stay in place.
disable-model-invocation: true
---

# /delete-comment

jawb bans code comments (`jawb/no-comments` in `eslint.config.mjs`). Older files are grandfathered by a **ratchet**: `eslint-suppressions.json` records how many comments each file still has. It is a per-file cap: lint fails when a file goes over its count, and also when it goes under until the baseline is pruned, so the count only goes down. (Swapping an old comment for a new one in the same file stays at the cap, so reviews still watch for added comments.) This skill retires the comments in one **scope** (a set of paths) per pull request.

**Decision Records stay where they are for now.** Don't move them into ADRs and don't write new ADRs from them: that costs more than it returns while the codebase is still changing fast. They stay in the code, under the file's baseline. Spend the effort on the comments that go: Tautology, Stale and Excuse.

`$ARGUMENTS` is the scope. With no arguments, pick the next scope from `comments.mjs count` (it prints comments and removed lines per directory): the directory with the most remaining comments, sized so `strip` removes at most about 1,000 lines. That is the limit `docs/workflow.md` sets for verified comment-only PRs; split a bigger directory by files.

The script used throughout is `node .claude/skills/delete-comment/scripts/comments.mjs` (call it `comments.mjs` below). It parses the code, so strings, regexes and JSX text are never mistaken for comments, and it keeps the comments lint allows (`isAllowedComment` in `eslint-rules/no-comments.mjs`): ESLint and TypeScript directives (`eslint-disable`, `@ts-expect-error` with a reason, `/// <reference>`) and bundler annotations (`@__PURE__`, `webpackChunkName`).

## 1. Ticket and scope

- `comments.mjs count <scope>` shows how many comments and lines the scope holds.
- Use the scope's existing Linear ticket in the **Jawb** team (key `JAWB`), or create "Delete comments in <scope>", per `docs/workflow.md` step 1.

## 2. Categorize every comment

`comments.mjs list <scope> > <scratch>/comments.jsonl` writes one JSON line per comment (`file`, `start`, `end`, `text`). Keep this file and the agents' reports outside the repository (the session scratchpad, or `/tmp`): they quote every deleted comment and must not be committed. Every line gets exactly one category, judged against the code around it:

| Category | Test | Action |
|---|---|---|
| **Tautology** | Repeats what the code, its names or its types already say | Delete |
| **Stale** | Describes code or behaviour that no longer exists or no longer matches | Delete |
| **Excuse** | Justifies a hack, shortcut, workaround, duplication or known gap ("for now", "TODO", "quick fix", "not ideal", a guard around a bug rather than a fix) | Delete. File a Linear issue only if the hack deserves one (see step 3) |
| **Decision Record** | Records an important, non-obvious choice or a constraint the code can't show, where losing it would let someone "fix" something deliberate | **Keep** the comment as it is |

When unsure between Decision Record and Tautology, keep it: a kept comment costs nothing now, and a wrongly deleted one loses the reason.

For more than about 150 comments, fan out to Haiku subagents (orchestrator mode, `/jawb-start`), one group of whole files each. Give each agent [CATEGORIZE.md](CATEGORIZE.md), its file list and its slice of `comments.jsonl`. Agents only read and report; they don't edit files. Spot-check about 10 categorizations per agent and every Excuse, and correct the report before acting on it. Decision Records need no check beyond a glance: keeping one is always safe.

Done when every line of `comments.jsonl` has a category in the report.

## 3. Excuses: ticket or not

An Excuse earns a Linear issue (in the **Jawb** team, labelled `Improvement`) only when the hack can hurt a student or a later change: wrong or lost data, a race, a security or privacy gap, a duplicated rule that can drift, a guard hiding a real bug, or a gap a student can hit. Quote the deleted comment and give its file and line, since the comment is about to disappear. Merge excuses about the same hack into one issue, and check the backlog first so you don't file a duplicate.

A cosmetic or self-contained shortcut with no realistic way to bite (a "not ideal" naming, a small local duplication, a TODO for a nice-to-have) gets no ticket: just delete the comment and count it in the PR body.

## 4. Strip and verify

Strip everything except the Decision Records in the report:

```bash
node .claude/skills/delete-comment/scripts/comments.mjs strip --keep <scratch>/report.jsonl <scope>
node .claude/skills/delete-comment/scripts/comments.mjs verify <scope>
npm run lint:prune
npm test
npm run lint
npx tsc --noEmit
```

`strip --keep` reads the report and keeps each comment whose category is "Decision Record" (matched by file and start line), deleting the rest. If any kept line no longer starts a comment (the files changed since `list`), it stops before writing anything: list and categorize those files again. `verify` compares each changed file's syntax tree with `HEAD` and fails if anything but comments changed. All must pass. `lint:prune` lowers the baseline in `eslint-suppressions.json` to the new counts; commit it with the deletions.

## 5. Ship

Open the PR per `docs/workflow.md`. It is **Low** tier: `verify` proves no behaviour changed. The PR body lists the counts per category (Decision Records kept), and the Linear issues filed for Excuses. Remaining comments: the total in `eslint-suppressions.json`.
