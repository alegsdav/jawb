/**
 * Experiences mirrored from the master resume (spec §5 A). Every entry (an item of an experience section) on the
 * master has one experience, keyed by its entry_id, so About Me and the tutor see what the resume shows.
 *
 * Mirroring goes both ways. An experience whose entry is gone from the master is unlinked (entry_id = null, it becomes
 * "Not on resume"), never deleted. An experience with an entry can't be deleted or re-pointed here (memory.ts), so
 * removing it from the resume is the only way to get rid of it. Facts with an entry_id are linked to that entry's
 * experience. Idempotent: running it again changes nothing once the master and the experiences agree.
 *
 * `backfillExperiences` is pure; `runBackfill` applies it through a MemoryStore.
 */
import { headingKey } from "../doc/outline";
import { isUniqueViolation } from "../db";
import type { Fact, Item, Resume } from "../types";
import type { MemoryStore, NewExperience } from "./memoryStore";
import type { Experience, ExperienceKind } from "./types";

const TITLE_MAX = 120;
const clip = (s: string) => (s.length > TITLE_MAX ? s.slice(0, TITLE_MAX) : s);

/** Sections that describe the student but are not experiences; their entries never become experiences. */
const NOT_EXPERIENCE_HEADINGS = new Set([
  "skills",
  "technical skills",
  "interests",
  "languages",
  "coursework",
  "relevant coursework",
  "summary",
  "objective",
  "profile",
  "certifications",
]);

export type ExperiencePlan = {
  /** Experiences to create: one per mirrored master entry that has none yet. */
  toCreate: NewExperience[];
  /** Ids of experiences whose entry is no longer on the master: they become "Not on resume" (entry_id null). */
  toUnlink: string[];
  /** Facts with no experience yet whose entry_id is an entry that has (or will have) an experience. */
  factLinks: { fact_id: string; entry_id: string }[];
};

/**
 * The kind of experience for a section heading. Checked in this order, case-insensitively, by substring:
 * Education, then Project(s), then Leadership / Activities / Involvement / Volunteer, then Experience / Work /
 * Employment; anything else is "other" (Honors & Awards, for example).
 */
export function kindForSection(title: string): ExperienceKind {
  const k = headingKey(title);
  if (/\beducation/.test(k)) return "education";
  if (/\bproject/.test(k)) return "project";
  if (/\b(leadership|activit|involve|volunteer)/.test(k)) return "leadership";
  if (/\b(experience|work|employment)/.test(k)) return "work";
  return "other";
}

/** False for sections that are not experiences (skills, interests, languages, summary, and so on). */
export function isExperienceSection(title: string): boolean {
  return !NOT_EXPERIENCE_HEADINGS.has(headingKey(title));
}

/** The ids of the master's entries that can be experiences (items of experience sections). Used to validate entry ids. */
export function masterEntryIds(master: Resume | null | undefined): Set<string> {
  return new Set(
    (master?.sections ?? []).filter((s) => isExperienceSection(s.title)).flatMap((s) => s.items.map((it) => it.id)),
  );
}

/** The master entries that mirror as experiences, with their kind. */
function mirroredEntries(master: Resume): { kind: ExperienceKind; item: Item }[] {
  return (master.sections ?? [])
    .filter((s) => isExperienceSection(s.title))
    .flatMap((s) => {
      const kind = kindForSection(s.title);
      return s.items.map((item) => ({ kind, item }));
    });
}

/**
 * True when the experiences need writing: a mirrored master entry has no experience, or an experience's entry is no
 * longer mirrored (it has to be unlinked). Pure; runBackfill writes exactly what backfillExperiences plans.
 */
export function backfillNeeded(master: Resume, existing: Experience[]): boolean {
  const entries = new Set(mirroredEntries(master).map((m) => m.item.id));
  const have = new Set(existing.map((e) => e.entry_id).filter((x): x is string => !!x));
  if ([...entries].some((id) => !have.has(id))) return true;
  return existing.some((e) => !!e.entry_id && !entries.has(e.entry_id));
}

/**
 * The plan that brings experiences in line with the master. An entry's title is its role line (subtitle) when it
 * has one, with the entry line (title) as the organization; otherwise the entry line is the title.
 */
export function backfillExperiences(master: Resume, existing: Experience[], facts: Fact[]): ExperiencePlan {
  const entries = new Set(mirroredEntries(master).map((m) => m.item.id));
  const toUnlink = existing.filter((e) => !!e.entry_id && !entries.has(e.entry_id)).map((e) => e.id);

  const have = new Set(existing.map((e) => e.entry_id).filter((x): x is string => !!x && entries.has(x)));
  const toCreate: NewExperience[] = [];
  for (const { kind, item } of mirroredEntries(master)) {
    if (have.has(item.id)) continue;
    have.add(item.id);
    const role = item.subtitle.trim();
    const entry = item.title.trim();
    toCreate.push({
      kind,
      title: clip(role || entry || "Untitled"),
      org: role && entry ? clip(entry) : null,
      dates: item.dates.trim() || null,
      location: item.location.trim() || null,
      entry_id: item.id,
    });
  }

  const factLinks = facts
    .filter((f) => !f.experience_id && f.entry_id && have.has(f.entry_id))
    .map((f) => ({ fact_id: f.id, entry_id: f.entry_id as string }));
  return { toCreate, toUnlink, factLinks };
}

/**
 * Applies the mirror for one student: creates, unlinks and fact links, each only when there is something to write.
 * `master` is null when the student has no resume; then nothing is mirrored and experiences are left as they are
 * (a missing master is not a signal to unlink). Safe to run on every read. A concurrent run that creates the same
 * experience first (unique violation) counts as done.
 *
 * Deleting an experience that is still on the resume is refused in memory.ts, so a re-derived experience after
 * "Delete all memory" is expected: those entries are on the resume and come back from it, with nothing else.
 */
export async function runBackfill(
  store: MemoryStore,
  userId: string,
  master: Resume | null,
): Promise<{ created: number; unlinked: number; linked: number }> {
  if (!master) return { created: 0, unlinked: 0, linked: 0 };
  const existing = await store.listExperiences(userId);
  const facts = await store.listFacts(userId);
  const plan = backfillExperiences(master, existing, facts);

  const unlinkIds = new Set(plan.toUnlink);
  for (const id of plan.toUnlink) await store.updateExperience(userId, id, { entry_id: null });

  const byEntry = new Map(
    existing.filter((e) => e.entry_id && !unlinkIds.has(e.id)).map((e) => [e.entry_id as string, e.id]),
  );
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
  return { created, unlinked: plan.toUnlink.length, linked };
}
