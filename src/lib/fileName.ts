import { localToday } from "@/lib/dates";

const MAX_BYTES = 200;
const MAX_PART_BYTES = 80;
const ILLEGAL = /[<>:"/\\|?*\p{Cc}\p{Cf}]/gu;
const JOINERS = /[\u200C\u200D]/;
const encoder = new TextEncoder();

function sanitizePart(part: string): string {
  return part.normalize("NFC").replace(ILLEGAL, (ch) => (JOINERS.test(ch) ? ch : " ")).replace(/\s+/g, " ").trim().replace(/^[. ]+/, "").replace(/[. ]+$/, "");
}

function capBytes(s: string, max: number): string {
  let out = "";
  let used = 0;
  for (const ch of s) {
    const n = encoder.encode(ch).length;
    if (used + n > max) break;
    out += ch;
    used += n;
  }
  return out.replace(/[\s.-]+$/, "");
}

export function downloadBaseName(parts: (string | null | undefined)[]): string {
  const joined = parts
    .map((p) => sanitizePart(p ?? ""))
    .filter((p) => p !== "")
    .join(" - ");
  return capBytes(joined, MAX_BYTES) || "Resume";
}

export function resumeFileBase({ name, label, date }: { name?: string | null; label?: string | null; date: Date }): string {
  const day = Number.isNaN(date.getTime()) ? null : localToday(date);
  return downloadBaseName([
    capBytes(sanitizePart(name ?? ""), MAX_PART_BYTES),
    capBytes(sanitizePart(label ?? "") || "Resume", MAX_PART_BYTES),
    day,
  ]);
}
