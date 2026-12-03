import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RUNTIME_SOURCE = fileURLToPath(new URL("../../src/lib/tutor/runtime.ts", import.meta.url));

export const RUNTIME_HAS_STRUCTURAL = /\breplace_entry\s*:/.test(readFileSync(RUNTIME_SOURCE, "utf8"));
