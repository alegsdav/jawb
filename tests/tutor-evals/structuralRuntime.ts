/**
 * Whether the runtime offers the structural tools (v2.5 §2). The structural cases in structural.test.ts need the
 * runtime's edit gate and cap (workstream B); until it is merged they are skipped, and the suite stays green.
 *
 * runtime.ts exports no tool-name list today, so this reads its source and looks for a `replace_entry:` entry in the
 * tool table or in ACTION_DESCRIPTIONS. Once runtime.ts exports its tool names, import them here instead.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RUNTIME_SOURCE = fileURLToPath(new URL("../../src/lib/tutor/runtime.ts", import.meta.url));

export const RUNTIME_HAS_STRUCTURAL = /\breplace_entry\s*:/.test(readFileSync(RUNTIME_SOURCE, "utf8"));
