import type { MatchMap } from "../posting/match";
import { outlineFromDoc } from "../doc/outline";
import { resumeDoc } from "../resume";
import type { Resume } from "../types";

export type CutFit = "red" | "yellow" | "unrated" | "green";
export type CutCandidate = { bullet_id: string; entry_id: string; fit: CutFit; text: string };

const FIT_RANK: Record<CutFit, number> = { red: 0, yellow: 1, green: 2, unrated: 3 };

type Ranked = CutCandidate & { entrySize: number; position: number; order: number };

export function cutOrder(resume: Resume, match: MatchMap | null, limit = 8): CutCandidate[] {
  const fits = new Map((match?.bullets ?? []).map((b) => [b.bullet_id, b]));
  const ranked: Ranked[] = [];
  let order = 0;
  for (const section of outlineFromDoc(resumeDoc(resume)).sections) {
    for (const item of section.items) {
      const bullets = item.bullets.filter((b) => b.text.trim() !== "");
      bullets.forEach((bullet, position) => {
        const current = order++;
        if (bullets.length < 2) return;
        const rated = fits.get(bullet.id);
        const fit: CutFit = rated && (rated.text === undefined || rated.text.trim() === bullet.text.trim()) ? rated.fit : "unrated";
        ranked.push({
          bullet_id: bullet.id,
          entry_id: item.id,
          fit,
          text: bullet.text.trim(),
          entrySize: bullets.length,
          position,
          order: current,
        });
      });
    }
  }
  const perEntry = new Map<string, number>();
  return ranked
    .sort(
      (a, b) =>
        FIT_RANK[a.fit] - FIT_RANK[b.fit] ||
        b.entrySize - a.entrySize ||
        b.position - a.position ||
        a.order - b.order,
    )
    .filter((c) => {
      const taken = perEntry.get(c.entry_id) ?? 0;
      if (taken >= c.entrySize - 1) return false;
      perEntry.set(c.entry_id, taken + 1);
      return true;
    })
    .slice(0, limit)
    .map(({ bullet_id, entry_id, fit, text }) => ({ bullet_id, entry_id, fit, text }));
}
