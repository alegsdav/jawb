# Lint runs in CI, not in `next build`

`next.config.ts` sets `eslint.ignoreDuringBuilds`. `next build` lints through ESLint's Node API, which ignores the bulk-suppressions baseline in `eslint-suppressions.json`, so every grandfathered comment would fail the Vercel build (ADR 0001). The CLI applies the baseline, so lint runs as `npm run lint` in the `checks` job of `.github/workflows/ci.yml`, a required check on `main`. Lint therefore still blocks every merge, just not the deploy itself.
