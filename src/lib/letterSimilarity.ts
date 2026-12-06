export const SIMILAR_THRESHOLD = 0.35;

const MIN_WORDS = 40;
const SHINGLE = 3;
const SALUTATION = /^dear\b/i;
const SIGN_OFF = /^(sincerely|best|thank you|thanks|regards|warmly|cheers)\b/i;

export type SimilarLetter = { job_id: string; company: string; title: string; score: number };

export type LetterOther = { job_id: string; company: string | null; title: string | null; cover_letter: string | null };

function bodyLines(letter: string): string[] {
  let lines = letter
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines[0] && SALUTATION.test(lines[0])) lines = lines.slice(1);
  const tail = Math.max(0, lines.length - 2);
  const signOff = lines.slice(tail).findIndex((l) => SIGN_OFF.test(l) && l.split(/\s+/).length <= 4);
  if (signOff !== -1) lines = lines.slice(0, tail + signOff);
  return lines;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function normalizedWords(letter: string, names: string[]): string[] {
  let text = bodyLines(letter).join(" ").replace(/\[[^\]\n]*\]/g, " ").toLowerCase();
  const sorted = names
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const name of sorted) {
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name)}(?![\\p{L}\\p{N}])`, "giu"), " ");
  }
  return text.replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
}

function shingles(words: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + SHINGLE <= words.length; i++) out.add(words.slice(i, i + SHINGLE).join(" "));
  return out;
}

export function letterSimilarity(a: string, b: string, names: string[]): number {
  const wa = normalizedWords(a, names);
  const wb = normalizedWords(b, names);
  if (wa.length < MIN_WORDS || wb.length < MIN_WORDS) return 0;
  const sa = shingles(wa);
  const sb = shingles(wb);
  let both = 0;
  for (const s of sa) if (sb.has(s)) both++;
  const union = sa.size + sb.size - both;
  return union === 0 ? 0 : both / union;
}

export function closestLetter(letter: string, others: LetterOther[], names: string[]): SimilarLetter | null {
  if (!letter.trim()) return null;
  let best: SimilarLetter | null = null;
  for (const other of others) {
    if (!other.cover_letter?.trim()) continue;
    const company = other.company ?? "";
    const title = other.title ?? "";
    const score = letterSimilarity(letter, other.cover_letter, [...names, company, title]);
    if (!best || score > best.score) best = { job_id: other.job_id, company, title, score };
  }
  return best && best.score >= SIMILAR_THRESHOLD ? best : null;
}
