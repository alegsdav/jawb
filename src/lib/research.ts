export type JobResearch = {
  url: string;
  page_text: string;
  notes: string;
  phrases: string[];
  values: string[];
  extracted_at: string | null;
};

export const emptyResearch = (): JobResearch => ({ url: "", page_text: "", notes: "", phrases: [], values: [], extracted_at: null });

export const RESEARCH_MIGRATION_HINT = "Run supabase/migrations/0019_job_research.sql first.";

export const RESEARCH_LIMITS = { url: 500, page_text: 12000, notes: 3000, phrase: 60, value: 160, phrases: 8, values: 6 } as const;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max).trim() : "");

const uniqueItems = (v: unknown, max: number, count: number): string[] => {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") continue;
    const t = item.trim().slice(0, max).trim();
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length === count) break;
  }
  return out;
};

export function normalizeResearch(raw: unknown): JobResearch | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const url = text(r.url, RESEARCH_LIMITS.url);
  const page_text = text(r.page_text, RESEARCH_LIMITS.page_text);
  const notes = text(r.notes, RESEARCH_LIMITS.notes);
  const phrases = uniqueItems(r.phrases, RESEARCH_LIMITS.phrase, RESEARCH_LIMITS.phrases);
  const values = uniqueItems(r.values, RESEARCH_LIMITS.value, RESEARCH_LIMITS.values);
  if (!url && !page_text && !notes && !phrases.length && !values.length) return null;
  return {
    url,
    page_text,
    notes,
    phrases,
    values,
    extracted_at: typeof r.extracted_at === "string" ? r.extracted_at : null,
  };
}

const normalizeSpaces = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

function appearsIn(needle: string, hay: string): boolean {
  let at = hay.indexOf(needle);
  while (at !== -1) {
    if (!isWordChar(hay[at - 1]) && !isWordChar(hay[at + needle.length])) return true;
    at = hay.indexOf(needle, at + 1);
  }
  return false;
}

export function verbatimOnly(items: string[], source: string, max: number, length: number = RESEARCH_LIMITS.phrase): string[] {
  const hay = normalizeSpaces(source);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const full = item.replace(/\s+/g, " ").trim();
    if (!full || full.length > length || !appearsIn(normalizeSpaces(full), hay)) continue;
    const key = normalizeSpaces(full);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(full);
    if (out.length === max) break;
  }
  return out;
}
