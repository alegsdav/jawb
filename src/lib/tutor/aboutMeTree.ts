/**
 * The About Me tree (spec §5 D): a pure function from the student's Memory, and the live master resume, to the
 * folder/file tree the About Me tab draws. No React, no I/O; the component adds open/closed state and editing on top.
 *
 * Shape: top-level folders in display order. Kind folders (Projects, Work, ...) hold experience folders; an
 * experience folder holds the lines of its resume entry (read-only "On resume" rows), then its facts, then its saved
 * bullets. Facts with no experience go in Other, under an "Other things you've told me" folder. Empty kind folders are
 * hidden except Projects and Work. Field values that may be missing at runtime (experience_id, entry_id) are read as null.
 *
 * With the master, every non-empty line of the resume is shown exactly once: the header under Contact, skills and
 * tools lines under Skills, an entry's detail lines and bullets under its experience, anything else under its
 * section's folder (or Other). A fact whose text copies any resume line (bullet or detail) is not listed: the line is the row.
 */
import { flattenDoc } from "../doc/model";
import { headingKey, outlineFromDoc, outlineGroups } from "../doc/outline";
import type { FlatParagraph } from "../doc/types";
import type { Fact, Resume } from "../types";
import { bulletTextMap, resumeDoc } from "../resume";
import { isExperienceSection, isLabelEntry, kindForSection } from "./backfill";
import { normalizeForDedupe } from "./dedupeText";
import type { Experience, ExperienceKind, Memory, SavedBullet } from "./types";
import type { MemoryPatch } from "./api-contract";

/** A fact the tutor saved less than this long ago shows the "New" pill. */
export const NEW_FACT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Allowance for a server clock that runs slightly ahead of the browser's. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export type ListKey = "goals" | "skills" | "avoid";

/** Folder ids: the resume's header, the profile summary, the three list folders, the five kind folders, and Unsorted. */
export type FolderId = "contact" | "summary" | ListKey | ExperienceKind | "unsorted";

export type FolderNode = {
  type: "folder";
  key: string;
  id: FolderId;
  label: string;
  /** Number of direct children (files and folders), shown muted beside the name. */
  count: number;
  children: TreeNode[];
};

export type ExperienceNode = {
  type: "experience";
  key: string;
  experience: Experience;
  /** "Title — org", or the title alone when there is no org. */
  label: string;
  /** True when the entry is on the master resume (entry_id set); false is the "Not on resume" badge. */
  onResume: boolean;
  count: number;
  children: TreeNode[];
};

export type SummaryNode = { type: "summary"; key: "summary"; text: string };

export type ListItemNode = { type: "list-item"; key: string; list: ListKey; index: number; text: string };

export type FactNode = {
  type: "fact";
  key: string;
  fact: Fact;
  /** Saved by the tutor in the last 24 hours. */
  isNew: boolean;
};

export type BulletNode = { type: "bullet"; key: string; bullet: SavedBullet };

/**
 * A line of the master resume, read-only in About Me: a header line, an entry's detail line (dates, GPA, coursework),
 * a bullet, or a skills line. `target` is what "Edit in resume" points at: the bullet, or the entry the line belongs to.
 */
export type ResumeLineNode = {
  type: "resume-line";
  key: string;
  /** The paragraph's id on the master. */
  lineId: string;
  /** The line as written on the resume (a tab between left and right parts is kept). */
  text: string;
  target: { bullet_id?: string; entry_id?: string };
};

export type TreeNode = FolderNode | ExperienceNode | SummaryNode | ListItemNode | FactNode | BulletNode | ResumeLineNode;

export const FOLDER_LABEL: Record<FolderId, string> = {
  contact: "Contact",
  summary: "How the tutor sees you",
  goals: "Goals",
  project: "Projects",
  work: "Work",
  leadership: "Leadership & Activities",
  education: "Education",
  other: "Other",
  unsorted: "Other things you've told me",
  skills: "Skills",
  avoid: "Don't bring up",
};

/** Kind folders in display order (between Goals and Skills). Projects and Work always show. */
const KIND_ORDER: ExperienceKind[] = ["project", "work", "leadership", "education", "other"];
const ALWAYS_SHOWN_KINDS: ExperienceKind[] = ["project", "work"];

/** Milliseconds since epoch, or 0 for a missing or unparseable timestamp (sorts first, never throws). */
function ms(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

/** True for a tutor-saved fact created in the last 24 hours (a little clock skew into the future is allowed). */
export function isNewFact(fact: Fact, now: Date): boolean {
  if (fact.source !== "tutor") return false;
  const created = Date.parse(fact.created_at);
  if (Number.isNaN(created)) return false;
  const age = now.getTime() - created;
  return age < NEW_FACT_WINDOW_MS && age > -CLOCK_SKEW_MS;
}

/** "Title — org", or just the title. */
export function experienceLabel(e: Experience): string {
  return e.org ? `${e.title} — ${e.org}` : e.title;
}

/** Lines of a skills or tools list: "Skills: …", "Languages & Tools | …", "Technologies: …" (a label, then a separator). */
const SKILLS_LINE =
  /^(technical skills|skills|languages|tools|technologies|frameworks)\b(\s*(&|and)\s*(tools|technologies|frameworks|interests))?\s*[:|]/i;
/** Sections whose every line is a skills line. */
const SKILLS_SECTIONS = new Set([
  "skills", "technical skills", "skills & interests", "skills and interests", "languages", "tools", "technologies",
]);

/** Where a master line goes, and the entry it belongs to (for "Edit in resume"). */
type ResumeRows = {
  /** The header lines (name, contact). */
  contact: ResumeLineNode[];
  /** Skills, tools and languages lines. */
  skills: ResumeLineNode[];
  /** Lines of sections that are not experiences and not skills (summary, interests, ...). */
  other: ResumeLineNode[];
  /** Lines of an entry with no experience yet, by the kind of its section. */
  byKind: Map<ExperienceKind, ResumeLineNode[]>;
  /** Lines of an entry that has an experience, by experience id: its detail lines, bullets and label lines. */
  byExperience: Map<string, ResumeLineNode[]>;
};

/**
 * The master's lines, placed under the About Me folders. Every non-empty line of the outline lands in exactly one list
 * (a section heading is not a row: its folder is the row's home). A label line ("GPA …", "Relevant Coursework: …")
 * belongs to the entry before it in its section, as the resume reads.
 */
function resumeRows(master: Resume, experiences: Experience[]): ResumeRows {
  const doc = resumeDoc(master);
  const outline = outlineFromDoc(doc);
  const groups = outlineGroups(doc);
  const paragraphs = new Map<string, FlatParagraph>(flattenDoc(doc).map((p) => [p.id, p]));
  const linesOf = (key: string): FlatParagraph[] =>
    (groups.get(key) ?? []).flatMap((id) => {
      const p = paragraphs.get(id);
      return p && p.text.trim() ? [p] : [];
    });
  const byEntry = new Map<string, Experience>();
  for (const e of experiences) if (e.entry_id) byEntry.set(e.entry_id, e);

  const rows: ResumeRows = { contact: [], skills: [], other: [], byKind: new Map(), byExperience: new Map() };
  const push = <T>(map: Map<T, ResumeLineNode[]>, key: T, node: ResumeLineNode) => {
    const list = map.get(key) ?? [];
    list.push(node);
    map.set(key, list);
  };
  const lineNode = (p: FlatParagraph, entryId: string): ResumeLineNode => ({
    type: "resume-line",
    key: `line:${p.id}`,
    lineId: p.id,
    text: p.text.trim(),
    target: p.listType !== null ? { bullet_id: p.id } : { entry_id: entryId },
  });
  const isSkillsLine = (p: FlatParagraph) => p.listType === null && SKILLS_LINE.test(p.text.trim());

  for (const p of linesOf("header")) {
    rows.contact.push(lineNode(p, p.id));
  }

  for (const section of outline.sections) {
    const experienceSection = isExperienceSection(section.title);
    const kind = kindForSection(section.title);
    const skillsSection = SKILLS_SECTIONS.has(headingKey(section.title));
    /** The entry the next label lines belong to: its id, and its experience when it has one. */
    let anchor: { id: string; experience: Experience | null } | null = null;
    const placeUnderAnchor = (node: ResumeLineNode) => {
      if (anchor?.experience) push(rows.byExperience, anchor.experience.id, node);
      else push(rows.byKind, kind, node);
    };

    for (const item of section.items) {
      const lines = linesOf(item.id);
      if (!experienceSection) {
        for (const p of lines) {
          if (skillsSection || isSkillsLine(p)) rows.skills.push(lineNode(p, item.id));
          else rows.other.push(lineNode(p, item.id));
        }
        continue;
      }
      if (isLabelEntry(item)) {
        for (const p of lines) {
          if (isSkillsLine(p)) rows.skills.push(lineNode(p, item.id));
          else if (anchor) placeUnderAnchor(lineNode(p, anchor.id));
          else push(rows.byKind, kind, lineNode(p, item.id));
        }
        continue;
      }
      const experience = byEntry.get(item.id) ?? null;
      anchor = { id: item.id, experience };
      for (const p of lines) {
        // A mapped entry's first line is the experience's own folder. (An orphan bullet can share the item's id.)
        if (experience && p.id === item.id && p.listType === null) continue;
        if (isSkillsLine(p)) rows.skills.push(lineNode(p, item.id));
        else if (experience) push(rows.byExperience, experience.id, lineNode(p, item.id));
        else push(rows.byKind, kind, lineNode(p, item.id));
      }
    }
  }
  return rows;
}

/**
 * Builds the About Me tree for a Memory. `now` decides which tutor facts show the "New" pill. `master` is the live
 * resume (null or absent: the tree shows the memory alone).
 */
export function buildTree(memory: Memory, now: Date = new Date(), master: Resume | null = null): TreeNode[] {
  const experiences = memory.experiences ?? [];
  const facts = memory.facts ?? [];
  const bullets = memory.saved_bullets ?? [];
  const profile = memory.profile;
  const rows = master ? resumeRows(master, experiences) : null;

  // A fact that copies a line of the resume (a bullet, or a detail line such as "GPA …" or "Relevant Coursework: …") is
  // that line's row, not a second one. A bullet link counts when the bullet is on the master (with no master, every
  // bullet link counts as one: its bullet is not shown anywhere else). Text is compared with normalizeForDedupe.
  const masterBullets = master ? bulletTextMap(master) : new Map<string, string>();
  const masterLines = new Set(
    master ? flattenDoc(resumeDoc(master)).map((p) => normalizeForDedupe(p.text)).filter(Boolean) : [],
  );
  const isMasterCopy = (f: Fact) =>
    (f.bullet_id ? !master || masterBullets.has(f.bullet_id) : false) || masterLines.has(normalizeForDedupe(f.text));

  const known = new Set(experiences.map((e) => e.id));
  const factsByExperience = new Map<string, Fact[]>();
  const looseFacts: Fact[] = [];
  for (const f of facts) {
    if (isMasterCopy(f)) continue;
    const id = f.experience_id ?? null;
    if (id !== null && known.has(id)) {
      const list = factsByExperience.get(id) ?? [];
      list.push(f);
      factsByExperience.set(id, list);
    } else {
      looseFacts.push(f);
    }
  }
  // A saved bullet whose experience is gone has nowhere to show, so it is left out of the tree.
  const bulletsByExperience = new Map<string, SavedBullet[]>();
  for (const b of bullets) {
    if (!known.has(b.experience_id)) continue;
    const list = bulletsByExperience.get(b.experience_id) ?? [];
    list.push(b);
    bulletsByExperience.set(b.experience_id, list);
  }

  const byCreated = <T extends { created_at: string }>(a: T, b: T) => ms(a.created_at) - ms(b.created_at);
  const factNode = (fact: Fact): FactNode => ({
    type: "fact",
    key: `fact:${fact.id}`,
    fact,
    isNew: isNewFact(fact, now),
  });

  const experienceNode = (e: Experience): ExperienceNode => {
    const children: TreeNode[] = [
      ...(rows?.byExperience.get(e.id) ?? []),
      ...(factsByExperience.get(e.id) ?? []).sort(byCreated).map(factNode),
      ...(bulletsByExperience.get(e.id) ?? [])
        .sort(byCreated)
        .map((bullet): BulletNode => ({ type: "bullet", key: `bullet:${bullet.id}`, bullet })),
    ];
    return {
      type: "experience",
      key: `exp:${e.id}`,
      experience: e,
      label: experienceLabel(e),
      onResume: Boolean(e.entry_id),
      count: children.length,
      children,
    };
  };

  // On-resume experiences first, then most recently updated first.
  const byOrder = (a: Experience, b: Experience) =>
    Number(Boolean(b.entry_id)) - Number(Boolean(a.entry_id)) || ms(b.updated_at) - ms(a.updated_at);

  const folder = (id: FolderId, children: TreeNode[]): FolderNode => ({
    type: "folder",
    key: `folder:${id}`,
    id,
    label: FOLDER_LABEL[id],
    count: children.length,
    children,
  });

  const listFolder = (list: ListKey, items: string[], lead: TreeNode[] = []): FolderNode =>
    folder(list, [
      ...lead,
      ...items.map((text, index) => ({ type: "list-item" as const, key: `${list}:${index}`, list, index, text })),
    ]);

  const kindFolder = (kind: ExperienceKind): FolderNode | null => {
    const children: TreeNode[] = experiences
      .filter((e) => e.kind === kind)
      .sort(byOrder)
      .map(experienceNode);
    children.push(...(rows?.byKind.get(kind) ?? []));
    if (kind === "other" && (looseFacts.length > 0 || (rows?.other.length ?? 0) > 0)) {
      children.push(folder("unsorted", [...(rows?.other ?? []), ...looseFacts.sort(byCreated).map(factNode)]));
    }
    if (children.length === 0 && !ALWAYS_SHOWN_KINDS.includes(kind)) return null;
    return folder(kind, children);
  };

  const tree: TreeNode[] = [];
  if (rows && rows.contact.length > 0) tree.push(folder("contact", rows.contact));
  tree.push(
    folder("summary", [{ type: "summary", key: "summary", text: profile?.summary ?? "" }]),
    listFolder("goals", profile?.goals ?? []),
  );
  for (const kind of KIND_ORDER) {
    const node = kindFolder(kind);
    if (node) tree.push(node);
  }
  tree.push(listFolder("skills", profile?.skills ?? [], rows?.skills ?? []));
  tree.push(listFolder("avoid", profile?.avoid ?? []));
  return tree;
}

/** True when an experience folder holds a "New" fact, so it starts expanded. */
export function hasNewFact(node: ExperienceNode): boolean {
  return node.children.some((c) => c.type === "fact" && c.isNew);
}

/**
 * Orders the PATCH requests the About Me tab sends. Each request takes the next number; a response may be
 * applied only while its number is still the newest, so a slow older response never overwrites a newer state.
 */
export function createRequestSequencer() {
  let last = 0;
  return {
    next(): number {
      last += 1;
      return last;
    },
    isLatest(id: number): boolean {
      return id === last;
    },
  };
}

/**
 * The ops that bring back a deleted fact. The deleted row is gone, so the fact is created again without an id: the
 * server's answer is the new row.
 */
export function restoreFactOps(fact: Pick<Fact, "text" | "experience_id">): MemoryPatch[] {
  return [{ op: "fact.upsert", fact: { text: fact.text, experience_id: fact.experience_id ?? null } }];
}

/**
 * The ops that bring back a deleted experience with its linked facts and saved bullets. The experience is created
 * again without an id, under the temporary id `tmpId`, and the rest refers to that id (the commit swaps it for the
 * server's id after the first op). The facts still exist, so they keep their ids.
 */
export function restoreExperienceOps(
  exp: Pick<Experience, "kind" | "title" | "org" | "dates" | "location" | "entry_id">,
  tmpId: string,
  facts: Pick<Fact, "id" | "text">[],
  bullets: Pick<SavedBullet, "text">[],
): MemoryPatch[] {
  return [
    {
      op: "experience.upsert",
      experience: {
        kind: exp.kind,
        title: exp.title,
        org: exp.org ?? null,
        dates: exp.dates ?? null,
        location: exp.location ?? null,
        entry_id: exp.entry_id ?? null,
      },
    },
    ...facts.map((f): MemoryPatch => ({ op: "fact.upsert", fact: { id: f.id, text: f.text, experience_id: tmpId } })),
    ...bullets.map((b): MemoryPatch => ({ op: "bullet.save", experience_id: tmpId, text: b.text })),
  ];
}

/** Ids created on screen before the server answers look like `tmp-xxxxxxxx`. */
export const TEMP_ID_PREFIX = "tmp-";
const TEMP_ID = /"(tmp-[a-z0-9]+)"/g;

/** The distinct temporary ids a JSON-serialisable value (a request body) refers to. */
export function temporaryIdsIn(value: unknown): string[] {
  const found = new Set<string>();
  for (const m of JSON.stringify(value).matchAll(TEMP_ID)) found.add(m[1]);
  return [...found];
}

/** Returns a copy of `value` with every string id in `map` swapped for its server id (any depth). */
export function remapIds<T>(value: T, map: ReadonlyMap<string, string>): T {
  if (map.size === 0) return value;
  const text = JSON.stringify(value);
  let out = text;
  for (const [from, to] of map) out = out.split(`"${from}"`).join(`"${to}"`);
  return JSON.parse(out) as T;
}
