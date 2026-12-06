import type { Resume } from "../types";
import { outlineFromDoc } from "../doc/outline";
import { resumeDoc } from "../resume";
import type { ValidationContext } from "./actions";

export type MasterIds = Pick<
  ValidationContext,
  "masterSectionIds" | "masterEntryIds" | "masterBulletIds" | "masterBulletsByEntry" | "entriesBySection"
>;

export function masterIdsOf(master: Resume): MasterIds {
  const outline = outlineFromDoc(resumeDoc(master));
  const masterSectionIds = new Set<string>();
  const masterEntryIds = new Set<string>();
  const masterBulletIds = new Set<string>();
  const masterBulletsByEntry = new Map<string, string[]>();
  const entriesBySection = new Map<string, { id: string; dates: string }[]>();
  for (const sec of outline.sections) {
    masterSectionIds.add(sec.id);
    entriesBySection.set(sec.id, sec.items.map((it) => ({ id: it.id, dates: it.dates })));
    for (const it of sec.items) {
      masterEntryIds.add(it.id);
      const bullets = it.bullets.map((b) => b.id);
      for (const id of bullets) masterBulletIds.add(id);
      masterBulletsByEntry.set(it.id, bullets);
    }
  }
  return { masterSectionIds, masterEntryIds, masterBulletIds, masterBulletsByEntry, entriesBySection };
}
