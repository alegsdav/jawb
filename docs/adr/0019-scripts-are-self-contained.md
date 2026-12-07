# Scripts in `scripts/` are self-contained

`scripts/create-invite.ts`, `scripts/ai-cost.ts` and `scripts/copy-fonts.mjs` run directly with Node (22.18+ runs TypeScript without a build step). Plain Node can't resolve the app's `@/` imports, so the scripts import nothing from `src/`. Their usage is in `README.md` (Commands, and Setup step 7).
