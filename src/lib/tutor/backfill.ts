/**
 * Experiences from the master resume (spec §5 A). Every entry on the master (an item of a section) gets one
 * experience, keyed by its entry_id, so the About Me tree and the tutor see the same things the resume shows.
 * Idempotent: entries that already have an experience are skipped, and facts already linked are left alone.
 * `backfillExperiences` is pure; `runBackfill` applies it through a MemoryStore.
 */
import { headingKey } from "../doc/outline";
import { isUniqueViolation } from "../db";
import type { Fact, Resume } from "../types";
import type { MemoryStore, NewExperience } from "./memoryStore";
import type { Experience, ExperienceKind } from "./types";

const TITLE_MAX = 120;
const clip = (s: string) => (s.length > TITLE_MAX ? s.slice(0, TITLE_MAX) : s);

export type ExperiencePlan = {
  /** Experiences to create (one per master entry that has none yet). */
  toCreate: NewExperience[];
  /** Facts with no experience yet whose entry_id is an entry that has (or will have) an experience. */
  factLinks: { fact_id: string; entry_id: string }[];
};

/**
 * The kind of experience for a section heading. Checked in this order, case-insensitively, by substring:
 * Education, then Project(s), then Leadership / Activities / Involvement / Volunteer, then Experience / Work /
 * Employment; anything else is "other".
 */
export function kindForSection(title: string): ExperienceKind {
  const k = headingKey(title);
  if (/\beducation/.test(k)) return "education";
  if (/\bproject/.test(k)) return "project";
  if (/\b(leadership|activit|involve|volunteer)/.test(k)) return "leadership";
  if (/\b(experience|work|employment)/.test(k)) return "work";
  return "other";
}

/** The ids of every entry (item) on the master. */
export function masterEntryIds(master: Resume | null | undefined): Set<string> {
  return new Set((master?.sections ?? []).flatMap((s) => s.items.map((it) => it.id)));
}

/**
 * True when the master has an entry with no experience (this covers "no experiences yet"). The cheap check the
 * GET route runs before loading facts.
 */
export function backfillNeeded(master: Resume, existing: Experience[]): boolean {
  const have = new Set(existing.map((e) => e.entry_id).filter((x): x is string => !!x));
  for (const id of masterEntryIds(master)) if (!have.has(id)) return true;
  return false;
}

/**
 * The plan that brings experiences in line with the master. An entry's title is its role line (subtitle) when it
 * has one, with the entry line (title) as the organization; otherwise the entry line is the title.
 */
export function backfillExperiences(master: Resume, existing: Experience[], facts: Fact[]): ExperiencePlan {
  const have = new Set(existing.map((e) => e.entry_id).filter((x): x is string => !!x));
  const toCreate: NewExperience[] = [];
  for (const s of master.sections ?? []) {
    const kind = kindForSection(s.title);
    for (const it of s.items) {
      if (have.has(it.id)) continue;
      have.add(it.id);
      const role = it.subtitle.trim();
      const entry = it.title.trim();
      toCreate.push({
        kind,
        title: clip(role || entry || "Untitled"),
        org: role && entry ? clip(entry) : null,
        dates: it.dates.trim() || null,
        location: it.location.trim() || null,
        entry_id: it.id,
      });
    }
  }
  const factLinks = facts
    .filter((f) => !f.experience_id && f.entry_id && have.has(f.entry_id))
    .map((f) => ({ fact_id: f.id, entry_id: f.entry_id as string }));
  return { toCreate, factLinks };
}

/**
 * Applies the backfill for one student. `master` is null when the student has no resume (nothing to do). Safe to
 * run on every read: when nothing is missing it returns after one query. A concurrent run that creates the same
 * experience first (unique violation) is treated as success.
 */
export async function runBackfill(
  store: MemoryStore,
  userId: string,
  master: Resume | null,
): Promise<{ created: number; linked: number }> {
  if (!master) return { created: 0, linked: 0 };
  const existing = await store.listExperiences(userId);
  if (!backfillNeeded(master, existing)) return { created: 0, linked: 0 };

  const facts = await store.listFacts(userId);
  const plan = backfillExperiences(master, existing, facts);
  const byEntry = new Map(existing.filter((e) => e.entry_id).map((e) => [e.entry_id as string, e.id]));

  let created = 0;
  for (const row of plan.toCreate) {
    try {
      const e = await store.insertExperience(userId, row);
      byEntry.set(row.entry_id as string, e.id);
      created++;
    } catch (err) {
      if (!isUniqueViolation(err as { code?: string })) throw err;
      const e = await store.findExperienceByEntry(userId, row.entry_id as string);
      if (e) byEntry.set(row.entry_id as string, e.id);
    }
  }

  let linked = 0;
  for (const link of plan.factLinks) {
    const experienceId = byEntry.get(link.entry_id);
    if (!experienceId) continue;
    await store.updateFact(userId, link.fact_id, { experience_id: experienceId });
    linked++;
  }
  return { created, linked };
}
