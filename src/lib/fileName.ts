const pad = (n: number) => String(n).padStart(2, "0");

export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const MAX_LENGTH = 150;
const MAX_PART_LENGTH = 60;
const ILLEGAL = /[<>:"/\\|?*\x00-\x1f\x7f]/g;

function sanitizePart(part: string): string {
  return part.replace(ILLEGAL, " ").replace(/\s+/g, " ").trim().replace(/^[. ]+/, "").replace(/[. ]+$/, "");
}

function capLength(s: string, max: number): string {
  let cut = s.slice(0, max);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return cut.replace(/[\s.-]+$/, "");
}

export function downloadBaseName(parts: (string | null | undefined)[]): string {
  const joined = parts
    .map((p) => sanitizePart(p ?? ""))
    .filter((p) => p !== "")
    .join(" - ");
  return capLength(joined, MAX_LENGTH) || "Resume";
}

export function resumeFileBase({ name, label, date }: { name?: string | null; label?: string | null; date: Date }): string {
  const day = Number.isNaN(date.getTime()) ? null : isoDay(date);
  return downloadBaseName([
    capLength(sanitizePart(name ?? ""), MAX_PART_LENGTH),
    capLength(sanitizePart(label?.trim() || "Resume"), MAX_PART_LENGTH),
    day,
  ]);
}
