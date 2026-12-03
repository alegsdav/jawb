# Lint runs through the ESLint CLI, not `next build`

`next.config.ts` sets `eslint.ignoreDuringBuilds`. `next build` lints through ESLint's Node API, which ignores the bulk-suppressions baseline in `eslint-suppressions.json`, so every grandfathered comment would fail it (ADR 0001). The CLI applies the baseline, so lint runs as `eslint` instead: in `npm run build` before `next build`, which is what Vercel runs, and as `npm run lint` in the `checks` job of `.github/workflows/ci.yml`. Lint therefore blocks both the merge and the deploy.

## Consequences

- The build passes `--pass-on-unpruned-suppressions`: two PRs that each prune the same file can merge into a baseline higher than the real count, and that bookkeeping must not stop a production deploy. CI keeps the strict check, so the next PR prunes it.
