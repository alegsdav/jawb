import { defineConfig } from "evalite/config";

// Live tutor evals (tests/tutor-evals/*.eval.ts). Each data item is a whole scripted conversation, so the timeout
// covers several model calls and judge calls.
export default defineConfig({
  testTimeout: 300_000,
  maxConcurrency: 3,
  scoreThreshold: 70,
});
