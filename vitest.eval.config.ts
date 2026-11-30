import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Live tutor evals (tests/tutor-evals/*.eval.ts), run by `npm run eval:tutor`. Each case is a whole scripted
// conversation with several model and judge calls, hence the long timeout. Skipped without GEMINI_API_KEY.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/tutor-evals/**/*.eval.ts"],
    testTimeout: 300_000,
    maxConcurrency: 3,
  },
});
