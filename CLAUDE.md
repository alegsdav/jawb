# jawb

`README.md` is the project manual: commands, layout, setup, and the conventions and guardrails every change follows.

## Shipping

Every change reaches `main` through a pull request, and `main` deploys to production. Before starting work, read `docs/workflow.md`: the ticket → branch → small PR → checks → review → merge → verify loop, the risk tiers that decide who merges, and the cloud-session branch rules.

- Commit as the owner, with Claude as co-author. Before the first commit in a session, check `git var GIT_AUTHOR_IDENT` against `docs/workflow.md` (Commit authorship).
- Write no code comments: lint rejects them. Record a decision someone could unknowingly undo as an ADR in `docs/adr/`.
- `/jawb-start` runs a session in orchestrator mode on top of this loop.
