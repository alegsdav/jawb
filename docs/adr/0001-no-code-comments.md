# No code comments; decisions live in ADRs

Code carries no comments. Most comments in this codebase repeated the code, went stale, or excused a shortcut that then spread, and nothing kept them true. What a comment can't be replaced by is a decision someone could unknowingly undo, so those go here in `docs/adr/`, where they're reviewed as decisions, and the rest is said by names, types and tests.

`jawb/no-comments` (`eslint-rules/no-comments.mjs`) enforces it. It allows only comments that tools read: `eslint-disable`/`eslint-enable` directives that name their rules (an optional `-- reason` after them is allowed; a bare `eslint-disable` or one that names `jawb/no-comments` is not, enforced by `jawb/no-comments-disable` and `tests/no-comments-disable.test.ts`), `@ts-expect-error` with a reason, `/// <reference>`, bundler annotations (`@__PURE__`, `#__NO_SIDE_EFFECTS__`, `webpack*`/`turbopack*` magic comments), and the `@vitest-environment` and `@jsxImportSource` pragmas. The list is `isAllowedComment` in that file; a tool pragma the project starts using goes on it, with a test. Coverage and formatter pragmas (`c8 ignore`, `prettier-ignore`) aren't allowed: the project uses neither tool. Comments written before the rule are grandfathered per file in `eslint-suppressions.json` (ESLint bulk suppressions), and `/delete-comment` retires them a slice at a time.

## Consequences

- The ratchet is a per-file cap that only moves down: a file over its count fails lint, and so does one under it until `npm run lint:prune` lowers the count. A change that deletes one old comment and writes a new one in the same file stays at the cap and passes, so review still has to catch added comments.
- SQL migrations keep their header comments. They aren't linted, and `README.md` asks each migration to say what it adds and what the app does without it.
