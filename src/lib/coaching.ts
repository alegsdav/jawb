import { guardNumbers, knownNumbers } from "./analysis";
import { freshFacts, hasPlaceholder } from "./facts";

const MAX_EXTRACTED = 6;

export function checkExtractedFacts(raw: unknown, source: string, max = MAX_EXTRACTED): { kept: string[]; dropped: number } {
  const r = raw as { facts?: unknown } | unknown[] | null;
  const list = Array.isArray(r) ? r : Array.isArray((r as { facts?: unknown } | null)?.facts) ? ((r as { facts: unknown[] }).facts) : [];
  const known = knownNumbers([source]);
  const kept: string[] = [];
  let dropped = 0;
  for (const item of list) {
    if (typeof item !== "string") continue;
    const t = item.replace(/\s+/g, " ").trim();
    if (!t || hasPlaceholder(t)) continue;
    if (guardNumbers(t, known).text !== t) {
      dropped++;
      continue;
    }
    kept.push(t);
  }
  return { kept: freshFacts(kept.map((text) => ({ text })), []).map((f) => f.text).slice(0, max), dropped };
}
