# Lint runs through the ESLint CLI, not `next build`

`next.config.ts` sets `eslint.ignoreDuringBuilds`. `next build` lints through ESLint's Node API, which ignores the bulk-suppressions baseline in `eslint-suppressions.json`, so every grandfathered comment would fail it (ADR 0001). The CLI applies the baseline, so lint runs as `eslint` instead: in `npm run build` before `next build`, which is what Vercel runs, and as `npm run lint` in the `checks` job of `.github/workflows/ci.yml`. Lint therefore blocks both the merge and the deploy.
