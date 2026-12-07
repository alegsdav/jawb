import { keywordInText } from "@/lib/keywords";

export type KeywordItem = { keyword: string; found: boolean };

export function keywordStatus(terms: string[], fields: string[]): KeywordItem[] {
  const seen = new Set<string>();
  const items: KeywordItem[] = [];
  for (const term of terms) {
    const keyword = term.trim();
    const key = keyword.toLowerCase();
    if (!keyword || seen.has(key)) continue;
    seen.add(key);
    items.push({ keyword, found: fields.some((f) => keywordInText(keyword, f)) });
  }
  return [...items.filter((i) => !i.found), ...items.filter((i) => i.found)];
}
