/**
 * Which facts the tutor may read: the same rule About Me uses to decide which facts it lists as rows. A fact that
 * copies a line of the resume (a bullet link on the master, or text equal to a master line) is that line's row, so
 * About Me does not list it twice. The prompt uses this same rule, so the model never reads a fact the student cannot
 * see. Pure; no React, no I/O.
 */
import { flattenDoc } from "../doc/model";
import { bulletTextMap, resumeDoc } from "../resume";
import type { Fact, Resume } from "../types";
import { normalizeForDedupe } from "./dedupeText";

/**
 * A predicate: does this fact copy a line of the resume? A bullet link counts when the bullet is on the master (with no
 * master, every bullet link counts: its bullet is shown nowhere else). Text is compared with normalizeForDedupe.
 */
export function resumeCopyTest(master: Resume | null): (f: Fact) => boolean {
  const masterBullets = master ? bulletTextMap(master) : new Map<string, string>();
  const masterLines = new Set(
    master ? flattenDoc(resumeDoc(master)).map((p) => normalizeForDedupe(p.text)).filter(Boolean) : [],
  );
  return (f) => (f.bullet_id ? !master || masterBullets.has(f.bullet_id) : false) || masterLines.has(normalizeForDedupe(f.text));
}

/** The facts the tutor may read: every fact that About Me lists as its own row (not a copy of a resume line). */
export function visibleFacts(facts: readonly Fact[], master: Resume | null): Fact[] {
  const isCopy = resumeCopyTest(master);
  return facts.filter((f) => !isCopy(f));
}
