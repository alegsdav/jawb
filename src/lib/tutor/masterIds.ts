/**
 * The master-document half of a ValidationContext (actions.ts): the ids of the sections, entries and bullets on the
 * current master, and each entry's bullets in order. One definition, used by every place that builds a context.
 */
import type { Resume } from "../types";
import { outlineFromDoc } from "../doc/outline";
import { resumeDoc } from "../resume";
import type { ValidationContext } from "./actions";

export type MasterIds = Pick<
  ValidationContext,
  "masterSectionIds" | "masterEntryIds" | "masterBulletIds" | "masterBulletsByEntry"
>;

/** The ids a structural or content action may name, read from the master as it is now. */
export function masterIdsOf(master: Resume): MasterIds {
  const outline = outlineFromDoc(resumeDoc(master));
  const masterSectionIds = new Set<string>();
  const masterEntryIds = new Set<string>();
  const masterBulletIds = new Set<string>();
  const masterBulletsByEntry = new Map<string, string[]>();
  for (const sec of outline.sections) {
    masterSectionIds.add(sec.id);
    for (const it of sec.items) {
      masterEntryIds.add(it.id);
      const bullets = it.bullets.map((b) => b.id);
      for (const id of bullets) masterBulletIds.add(id);
      masterBulletsByEntry.set(it.id, bullets);
    }
  }
  return { masterSectionIds, masterEntryIds, masterBulletIds, masterBulletsByEntry };
}
