import { localToday } from "@/lib/dates";

const MAX_BYTES = 200;
const MAX_PART_BYTES = 80;
const ILLEGAL = /[<>:"/\\|?*\p{Cc}]/gu;
const INVISIBLE = /[\p{Cf}\p{Cs}]/gu;
const KEPT_INVISIBLE = /^[\u200C\u200D\u{E0020}-\u{E007F}]$/u;
const EDGE_JOINERS = /^[\s.\u200C\u200D\u{E0020}-\u{E007F}]+|[\s.\u200C\u200D]+$/gu;
const encoder = new TextEncoder();
let graphemes: Intl.Segmenter | null | undefined;

function characters(s: string): string[] {
  if (graphemes === undefined) graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
  return graphemes ? Array.from(graphemes.segment(s), (g) => g.segment) : Array.from(s);
}

function sanitizePart(part: string): string {
  return part
    .normalize("NFC")
    .replace(INVISIBLE, (ch) => (KEPT_INVISIBLE.test(ch) ? ch : ""))
    .replace(ILLEGAL, " ")
    .replace(/\s+/g, " ")
    .replace(EDGE_JOINERS, "");
}

function capBytes(s: string, max: number): string {
  let out = "";
  let used = 0;
  for (const segment of characters(s)) {
    const n = encoder.encode(segment).length;
    if (used + n > max) break;
    out += segment;
    used += n;
  }
  return out.replace(/[\s.\-\u200C\u200D]+$/u, "");
}

export function downloadBaseName(parts: (string | null | undefined)[]): string {
  const joined = parts
    .map((p) => sanitizePart(p ?? ""))
    .filter((p) => p !== "")
    .join(" - ");
  return capBytes(joined, MAX_BYTES) || "Resume";
}

export function capPart(s: string | null | undefined): string {
  return capBytes(sanitizePart(s ?? ""), MAX_PART_BYTES);
}

export function resumeFileBase({ name, label, date }: { name?: string | null; label?: string | null; date: Date }): string {
  const day = Number.isNaN(date.getTime()) ? null : localToday(date);
  return downloadBaseName([capPart(name), capPart(label) || "Resume", day]);
}
