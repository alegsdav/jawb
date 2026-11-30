/**
 * Experiences mirrored from the master resume (spec §5 A). Every entry (an item of an experience section) on the
 * master has one experience, keyed by its entry_id, so About Me and the tutor see what the resume shows.
 *
 * Mirroring goes both ways. An experience whose entry is gone from the master is unlinked (entry_id = null, it becomes
 * "Not on resume"), never deleted. The one exception: an experience whose entry is now skipped (a non-experience
 * section, or an inline label line such as "Relevant Coursework: …") and that holds no facts and no saved bullets was
 * never a real experience, so it is deleted. An experience that an older version mirrored from a label line keeps its
 * entry but has its title and organization set back to the entry's real values.
 *
 * An experience with an entry can't be deleted or re-pointed by the student (memory.ts), so removing it from the
 * resume is the only way to get rid of it. Facts with an entry_id are linked to that entry's experience. Idempotent:
 * running it again changes nothing once the master and the experiences agree.
 *
 * `backfillExperiences` is pure; `runBackfill` applies it through a MemoryStore.
 */
import { headingKey } from "../doc/outline";
import { isUniqueViolation } from "../db";
import { normalizeForDedupe } from "./dedupeText";
import type { Fact, Item, Resume } from "../types";
import type { MemoryStore, NewExperience } from "./memoryStore";
import type { Experience, ExperienceKind, SavedBullet } from "./types";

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

/**
 * A line that labels a list of facts about the student rather than naming an experience: "Relevant Coursework: …",
 * "Languages & Tools | …", "Skills: …". Only a label followed by ":" or "|" counts. A GPA line ("GPA 3.85 …") counts too.
 */
const LABEL_LINE_RE =
  /^(relevant coursework|coursework|technical skills|skills|languages & tools|languages|tools|technologies|frameworks|certifications|interests|honors)\s*[:|]|^gpa\b/i;

/** True for a line that is a label (see LABEL_LINE_RE), not an experience's name. */
export function isLabelLine(text: string): boolean {
  return LABEL_LINE_RE.test(text.trim());
}

/**
 * True for an entry that is a label line itself: its title is one ("GPA 3.85 …", "Relevant Coursework: …" when it
 * starts the entry). Such an entry is skipped whole. A label line in the entry's second line only is dropped from the
 * experience's name (see roleOf), so the entry's first line, a citation or a job, is kept.
 */
export function isLabelEntry(item: Pick<Item, "title">): boolean {
  return isLabelLine(item.title);
}

export type ExperiencePlan = {
  /** Experiences to create: one per mirrored master entry that has none yet. */
  toCreate: NewExperience[];
  /** Ids of experiences whose entry is no longer on the master: they become "Not on resume" (entry_id null). */
  toUnlink: string[];
  /** Ids of experiences whose entry is now skipped and that hold nothing (no facts, no saved bullets): deleted. */
  toDelete: string[];
  /** Experiences an older version mirrored from a label line: their title and organization are set back. */
  toRefresh: { id: string; title: string; org: string | null }[];
  /** Experiences whose entry id went stale (the entry was re-created, e.g. by a rebuild): linked to the entry that matches. */
  relink: { id: string; entry_id: string }[];
  /** Mirrored experiences whose dates and location are clearly swapped (see hasSwappedDateLocation): the values exchanged. */
  toSwap: { id: string; dates: string | null; location: string | null }[];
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

/** True when an entry's first line names the experience: the line is its title or its organization (normalized). */
function namesMatch(entryLine: string, e: Pick<Experience, "title" | "org">): boolean {
  const key = normalizeForDedupe(entryLine);
  return key !== "" && (key === normalizeForDedupe(e.title) || (!!e.org && key === normalizeForDedupe(e.org)));
}

/**
 * Stale links, healed: an experience whose entry id is no longer on the master (the entry was re-created, for example
 * by a rebuild or a re-import) is linked to the one unlinked entry whose first line names it. Only when that match is
 * unambiguous both ways: one entry for the experience, and one experience for the entry. Pure; the server writes the
 * result (runBackfill) and About Me uses the same matches to show the entry's lines until then.
 */
export function matchRelinks(
  master: Resume | null | undefined,
  existing: Pick<Experience, "id" | "title" | "org" | "entry_id">[],
): { id: string; entry_id: string }[] {
  const mirrored = mirroredEntries(master ?? null).map((m) => m.item);
  const onMaster = new Set(mirrored.map((item) => item.id));
  const linked = new Set(existing.map((e) => e.entry_id).filter((x): x is string => !!x && onMaster.has(x)));
  const gone = existing.filter((e) => !!e.entry_id && !onMaster.has(e.entry_id));
  let free = mirrored.filter((item) => !linked.has(item.id));
  const out: { id: string; entry_id: string }[] = [];
  for (const e of gone) {
    const hits = free.filter((item) => namesMatch(item.title, e));
    if (hits.length !== 1) continue;
    if (gone.some((o) => o.id !== e.id && namesMatch(hits[0].title, o))) continue;
    out.push({ id: e.id, entry_id: hits[0].id });
    free = free.filter((item) => item.id !== hits[0].id);
  }
  return out;
}

/** The master entries that mirror as experiences, with their kind. */
function mirroredEntries(master: Resume | null): { kind: ExperienceKind; item: Item }[] {
  return (master?.sections ?? [])
    .filter((s) => isExperienceSection(s.title))
    .flatMap((s) => {
      const kind = kindForSection(s.title);
      return s.items.filter((item) => !isLabelEntry(item)).map((item) => ({ kind, item }));
    });
}

/** The ids of the master's entries that can be experiences. Used to validate entry ids. Same rule as mirroring. */
export function masterEntryIds(master: Resume | null | undefined): Set<string> {
  return new Set(mirroredEntries(master ?? null).map((m) => m.item.id));
}

/** The ids of master entries that exist but are skipped: in a non-experience section, or a label entry. */
function skippedEntryIds(master: Resume): Set<string> {
  const all = (master.sections ?? []).flatMap((s) =>
    s.items.map((item) => ({ item, skipped: !isExperienceSection(s.title) || isLabelEntry(item) })),
  );
  return new Set(all.filter((x) => x.skipped).map((x) => x.item.id));
}

/** The experience's role line: the entry's second line, unless that line is a label. */
function roleOf(item: Item): string {
  const role = item.subtitle.trim();
  return isLabelLine(role) ? "" : role;
}

const MONTH_RE = /\b(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\b/i;
const SEASON_RE = /\b(spring|summer|fall|autumn|winter)\b/i;
const YEAR_RE = /\b(19|20)\d{2}\b/;
const PRESENT_RE = /\b(present|current|expected|ongoing|to date)\b/i;
const RANGE_RE = /[–—]|\s-\s|\d-\d/;

/**
 * True when a line's right-hand part is a date or a date range: a month name or abbreviation, a season with a year, a
 * 4-digit year, "Present" / "Expected", or a "–" / "-" range ("June 2026 - Present", "Dec. 2024 – June 2025",
 * "2024-Expected June 2028"). A place ("Saratoga, CA", "Fall River, MA") is not. Pure.
 */
export function looksLikeDates(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return MONTH_RE.test(t) || (SEASON_RE.test(t) && YEAR_RE.test(t)) || YEAR_RE.test(t) || PRESENT_RE.test(t) || RANGE_RE.test(t);
}

/**
 * The dates and the location of an entry, by content. The outline keeps the first line's right part and the second
 * line's right part in two fields by position, but the resume lays them out either way ("Org<TAB>Dates" over
 * "Role<TAB>Location", or "Org<TAB>Location" over "Role<TAB>Dates"), so each part is classified by what it says.
 */
export function datesAndLocationOf(item: Pick<Item, "location" | "dates">): { dates: string | null; location: string | null } {
  const parts = [item.location, item.dates].map((s) => s.trim()).filter((s) => s !== "");
  return {
    dates: parts.find(looksLikeDates) ?? null,
    location: parts.find((s) => !looksLikeDates(s)) ?? null,
  };
}

/** The experience row for a mirrored entry (see backfillExperiences for the naming rule). */
function rowFor(kind: ExperienceKind, item: Item): NewExperience {
  const role = roleOf(item);
  const entry = item.title.trim();
  const { dates, location } = datesAndLocationOf(item);
  return {
    kind,
    title: clip(role || entry || "Untitled"),
    org: role && entry ? clip(entry) : null,
    dates,
    location,
    entry_id: item.id,
  };
}

/**
 * True when a mirrored experience's dates and location are clearly swapped: the dates field does not look like a date
 * and the location field does (an experience written before rowFor read them by content). Such a row only ever gets
 * its two values exchanged; a value that looks right is never touched.
 */
export function hasSwappedDateLocation(e: Pick<Experience, "dates" | "location">): boolean {
  return !looksLikeDates(e.dates ?? "") && looksLikeDates(e.location ?? "");
}

/**
 * True when the experiences need writing: a mirrored master entry has no experience, or an experience's entry is no
 * longer mirrored (it has to be unlinked or deleted). Pure; runBackfill writes exactly what backfillExperiences plans.
 */
export function backfillNeeded(master: Resume, existing: Experience[]): boolean {
  const entries = new Set(mirroredEntries(master).map((m) => m.item.id));
  const have = new Set(existing.map((e) => e.entry_id).filter((x): x is string => !!x));
  if ([...entries].some((id) => !have.has(id))) return true;
  return existing.some((e) => !!e.entry_id && (!entries.has(e.entry_id) || hasSwappedDateLocation(e)));
}

/**
 * The plan that brings experiences in line with the master. An entry's title is its role line (subtitle) when it
 * has one, with the entry line (title) as the organization; otherwise the entry line is the title.
 */
export function backfillExperiences(
  master: Resume,
  existing: Experience[],
  facts: Fact[],
  bullets: Pick<SavedBullet, "experience_id">[] = [],
): ExperiencePlan {
  const mirrored = mirroredEntries(master);
  const entries = new Set(mirrored.map((m) => m.item.id));
  const rows = new Map(mirrored.map(({ kind, item }) => [item.id, rowFor(kind, item)]));
  const skipped = skippedEntryIds(master);

  const relink = matchRelinks(master, existing);
  const relinked = new Set(relink.map((r) => r.id));
  const gone = existing.filter((e) => !!e.entry_id && !entries.has(e.entry_id) && !relinked.has(e.id));
  // An experience on a skipped entry that holds nothing was never real: delete it. Anything else is unlinked.
  const empty = (id: string) => !facts.some((f) => f.experience_id === id) && !bullets.some((b) => b.experience_id === id);
  const toDelete = gone.filter((e) => skipped.has(e.entry_id as string) && empty(e.id)).map((e) => e.id);
  const toUnlink = gone.filter((e) => !toDelete.includes(e.id)).map((e) => e.id);

  const toRefresh = existing
    .filter((e) => !!e.entry_id && entries.has(e.entry_id) && isLabelLine(e.title))
    .map((e) => {
      const row = rows.get(e.entry_id as string) as NewExperience;
      return { id: e.id, title: row.title, org: row.org };
    });

  const have = new Set(existing.map((e) => e.entry_id).filter((x): x is string => !!x && entries.has(x)));
  for (const r of relink) have.add(r.entry_id);
  const toCreate: NewExperience[] = [];
  for (const { item } of mirrored) {
    if (have.has(item.id)) continue;
    have.add(item.id);
    toCreate.push(rows.get(item.id) as NewExperience);
  }

  const factLinks = facts
    .filter((f) => !f.experience_id && f.entry_id && have.has(f.entry_id))
    .map((f) => ({ fact_id: f.id, entry_id: f.entry_id as string }));
  // Only the mirrored experiences that are clearly swapped: a user-edited value that looks right is never overwritten.
  const toSwap = existing
    .filter((e) => !!e.entry_id && entries.has(e.entry_id) && hasSwappedDateLocation(e))
    .map((e) => ({ id: e.id, dates: e.location, location: e.dates }));
  return { toCreate, toUnlink, toDelete, toRefresh, relink, toSwap, factLinks };
}

/**
 * Applies the mirror for one student: creates, refreshes, unlinks, deletes and fact links, each only when there is
 * something to write. `master` is null when the student has no resume; then nothing is mirrored and experiences are
 * left as they are (a missing master is not a signal to unlink). Safe to run on every read. A concurrent run that
 * creates the same experience first (unique violation) counts as done.
 *
 * Deleting an experience that is still on the resume is refused in memory.ts, so a re-derived experience after
 * "Delete all memory" is expected: those entries are on the resume and come back from it, with nothing else.
 */
export async function runBackfill(
  store: MemoryStore,
  userId: string,
  master: Resume | null,
): Promise<{ created: number; unlinked: number; linked: number; deleted: number }> {
  if (!master) return { created: 0, unlinked: 0, linked: 0, deleted: 0 };
  const existing = await store.listExperiences(userId);
  const facts = await store.listFacts(userId);
  const bullets = await store.listBullets(userId);
  const plan = backfillExperiences(master, existing, facts, bullets);

  for (const id of plan.toDelete) await store.deleteExperience(userId, id);
  for (const r of plan.toRefresh) await store.updateExperience(userId, r.id, { title: r.title, org: r.org });
  const unlinkIds = new Set(plan.toUnlink);
  for (const id of plan.toUnlink) await store.updateExperience(userId, id, { entry_id: null });
  for (const r of plan.relink) await store.updateExperience(userId, r.id, { entry_id: r.entry_id });
  for (const s of plan.toSwap) await store.updateExperience(userId, s.id, { dates: s.dates, location: s.location });

  const byEntry = new Map(
    existing.filter((e) => e.entry_id && !unlinkIds.has(e.id) && !plan.toDelete.includes(e.id)).map((e) => [e.entry_id as string, e.id]),
  );
  for (const r of plan.relink) byEntry.set(r.entry_id, r.id);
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
  return { created, unlinked: plan.toUnlink.length, linked, deleted: plan.toDelete.length };
}
