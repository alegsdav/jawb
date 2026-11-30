// `npm run eval:tutor`. Without GEMINI_API_KEY the live suite cannot run, so exit 0 with a message instead of
// letting Evalite report an empty run as a failure. With the key, run the live suite once.
import { spawnSync } from "node:child_process";

if (!process.env.GEMINI_API_KEY) {
  console.log("[eval:tutor] GEMINI_API_KEY is not set, so the live tutor evals were skipped (exit 0).");
  console.log("[eval:tutor] Set GEMINI_API_KEY (and optionally GEMINI_MODEL) and run again.");
  process.exit(0);
}

const result = spawnSync("npx", ["evalite", "run", "tests/tutor-evals/tutor.eval.ts"], { stdio: "inherit", shell: true });
process.exit(result.status ?? 1);
