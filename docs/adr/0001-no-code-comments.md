# No code comments; decisions live in ADRs

Code carries no comments. Most comments in this codebase repeated the code, went stale, or excused a shortcut that then spread, and nothing kept them true. What a comment can't be replaced by is a decision someone could unknowingly undo, so those go here in `docs/adr/`, where they're reviewed as decisions, and the rest is said by names, types and tests.

`jawb/no-comments` (`eslint-rules/no-comments.mjs`) enforces it. It allows only tool directives: `eslint-disable`/`eslint-enable`, `@ts-expect-error` with a reason, and `/// <reference>`. Comments written before the rule are grandfathered per file in `eslint-suppressions.json` (ESLint bulk suppressions), and `/delete-comment` retires them a slice at a time.

## Consequences

- The ratchet only moves down: a file that gains a comment fails lint, and so does one that loses a comment until `npm run lint:prune` lowers its count.
- SQL migrations keep their header comments. They aren't linted, and `README.md` asks each migration to say what it adds and what the app does without it.
