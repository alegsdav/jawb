/**
 * The About Me tree (spec §5 D): a pure function from the student's Memory, and the live master resume, to the
 * folder/file tree the About Me tab draws. No React, no I/O; the component adds open/closed state and editing on top.
 *
 * Shape: top-level folders in display order. Kind folders (Projects, Work, ...) hold experience folders; an
 * experience folder holds the lines of its resume entry (editable rows, each edited in the resume), then its facts, then
 * its saved bullets. Facts with no experience go in Other, under an "Other things you've told me" folder. Empty kind
 * folders are hidden except Projects and Work. Field values that may be missing at runtime (experience_id, entry_id)
 * are read as null. Membership (the dot on an experience or a bullet) is in the membership helpers at the end.
 *
 * With the master, every non-empty line of the resume is shown exactly once: the header under Contact, skills and
 * tools lines under Skills, an entry's detail lines and bullets under its experience, anything else under its
 * section's folder (or Other). A fact whose text copies any resume line (bullet or detail) is not listed: the line is the row.
 */
import { flattenDoc } from "../doc/model";
import { headingKey, outlineFromDoc, outlineGroups } from "../doc/outline";
import type { FlatParagraph } from "../doc/types";
import type { Fact, Resume } from "../types";
import { resumeDoc } from "../resume";
import { isExperienceSection, isLabelEntry, kindForSection, masterEntryIds, matchRelinks } from "./backfill";
import { resumeCopyTest } from "./visibleFacts";
import type { Experience, ExperienceKind, Memory, SavedBullet } from "./types";
import type { MemoryPatch } from "./api-contract";
import type { StructuralAction } from "./actions";

export const NEW_FACT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Allowance for a server clock that runs slightly ahead of the browser's. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** The list folders. strengths and gaps are the tutor's priorities: the model reads them (the opener prompt). */
export type ListKey = "goals" | "skills" | "avoid" | "strengths" | "gaps";

export type FolderId = "contact" | "summary" | "focus" | "today" | ListKey | ExperienceKind | "unsorted";

export type FolderNode = {
  type: "folder";
  key: string;
  id: FolderId;
  label: string;
  count: number;
  children: TreeNode[];
};

export type ExperienceNode = {
  type: "experience";
  key: string;
  experience: Experience;
  label: string;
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
  isNew: boolean;
};

export type BulletNode = { type: "bullet"; key: string; bullet: SavedBullet };

/** Today's rolling note (tutor_profile.day_summary), which the model reads. Editable, and cleared from About Me. */
export type DayNoteNode = { type: "day-note"; key: "day-note"; text: string };

/**
 * A line of the resume: a header line, an entry's title or detail line (dates, GPA, coursework), a bullet, or a skills
 * line. Every line is editable in About Me; a line is edited in the document (bridge.setLineText), so `lineId` is the
 * paragraph id it is edited by. `entry_id` and `experience_id` name the entry the line belongs to (null when it has none).
 */
export type ResumeLineNode = {
  type: "resume-line";
  key: string;
  lineId: string;
  text: string;
  isBullet: boolean;
  onResume: boolean;
  entry_id: string | null;
  experience_id: string | null;
};

export type MembershipState = {
  resumeIds?: ReadonlySet<string> | null;
  pendingOn?: ReadonlySet<string>;
  /**
   * The entry each just-placed experience went to, as the document reported it (applyStructural's entry id). It counts
   * at once, before the library's link comes back, so the dot is right without a reload.
   */
  pendingEntries?: ReadonlyMap<string, string>;
};

export function isExperienceOnResume(e: Experience, membership: MembershipState = {}, entryId: string | null = e.entry_id ?? null): boolean {
  const id = membership.pendingEntries?.get(e.id) ?? entryId;
  if (id) return membership.resumeIds ? membership.resumeIds.has(id) : true;
  return membership.pendingOn?.has(e.id) ?? false;
}

export function entryIdsOf(master: Resume | null, experiences: Experience[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!master) return out;
  const onMaster = masterEntryIds(master);
  for (const e of experiences) if (e.entry_id && onMaster.has(e.entry_id)) out.set(e.id, e.entry_id);
  for (const r of matchRelinks(master, experiences)) out.set(r.id, r.entry_id);
  return out;
}

export type TreeNode = FolderNode | ExperienceNode | SummaryNode | ListItemNode | FactNode | BulletNode | ResumeLineNode | DayNoteNode;

export const FOLDER_LABEL: Record<FolderId, string> = {
  contact: "Contact",
  summary: "How the tutor sees you",
  focus: "What the tutor is focusing on",
  strengths: "Strengths it sees",
  gaps: "Gaps to work on",
  today: "Notes from today's chat",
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

const KIND_ORDER: ExperienceKind[] = ["project", "work", "leadership", "education", "other"];
const ALWAYS_SHOWN_KINDS: ExperienceKind[] = ["project", "work"];

function ms(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

export function isNewFact(fact: Fact, now: Date): boolean {
  if (fact.source !== "tutor") return false;
  const created = Date.parse(fact.created_at);
  if (Number.isNaN(created)) return false;
  const age = now.getTime() - created;
  return age < NEW_FACT_WINDOW_MS && age > -CLOCK_SKEW_MS;
}

export function experienceLabel(e: Experience): string {
  return e.org ? `${e.title} — ${e.org}` : e.title;
}

const SKILLS_LINE =
  /^(technical skills|skills|languages|tools|technologies|frameworks)\b(\s*(&|and)\s*(tools|technologies|frameworks|interests))?\s*[:|]/i;
const SKILLS_SECTIONS = new Set([
  "skills", "technical skills", "skills & interests", "skills and interests", "languages", "tools", "technologies",
]);

type ResumeRows = {
  contact: ResumeLineNode[];
  skills: ResumeLineNode[];
  other: ResumeLineNode[];
  byKind: Map<ExperienceKind, ResumeLineNode[]>;
  byExperience: Map<string, ResumeLineNode[]>;
};

/**
 * The master's lines, placed under the About Me folders. Every non-empty line of the outline lands in exactly one list
 * (a section heading is not a row: its folder is the row's home). A label line ("GPA …", "Relevant Coursework: …")
 * belongs to the entry before it in its section, as the resume reads.
 */
function resumeRows(master: Resume, experiences: Experience[], resumeIds: ReadonlySet<string> | null, entryOf: Map<string, string>): ResumeRows {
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
  for (const e of experiences) {
    const entryId = entryOf.get(e.id);
    if (entryId) byEntry.set(entryId, e);
  }

  const rows: ResumeRows = { contact: [], skills: [], other: [], byKind: new Map(), byExperience: new Map() };
  const push = <T>(map: Map<T, ResumeLineNode[]>, key: T, node: ResumeLineNode) => {
    const list = map.get(key) ?? [];
    list.push(node);
    map.set(key, list);
  };
  const lineNode = (p: FlatParagraph, entryId: string | null, experienceId: string | null): ResumeLineNode => ({
    type: "resume-line",
    key: `line:${p.id}`,
    lineId: p.id,
    text: p.text.trim(),
    isBullet: p.listType !== null,
    onResume: resumeIds ? resumeIds.has(p.id) : true,
    entry_id: entryId,
    experience_id: experienceId,
  });
  const isSkillsLine = (p: FlatParagraph) => p.listType === null && SKILLS_LINE.test(p.text.trim());

  for (const p of linesOf("header")) {
    rows.contact.push(lineNode(p, null, null));
  }

  for (const section of outline.sections) {
    const experienceSection = isExperienceSection(section.title);
    const kind = kindForSection(section.title);
    const skillsSection = SKILLS_SECTIONS.has(headingKey(section.title));
    let anchor: { id: string; experience: Experience | null } | null = null;
    const placeUnderAnchor = (node: ResumeLineNode) => {
      if (anchor?.experience) push(rows.byExperience, anchor.experience.id, node);
      else push(rows.byKind, kind, node);
    };

    for (const item of section.items) {
      const lines = linesOf(item.id);
      if (!experienceSection) {
        for (const p of lines) {
          if (skillsSection || isSkillsLine(p)) rows.skills.push(lineNode(p, null, null));
          else rows.other.push(lineNode(p, null, null));
        }
        continue;
      }
      if (isLabelEntry(item)) {
        for (const p of lines) {
          if (isSkillsLine(p)) rows.skills.push(lineNode(p, null, null));
          else if (anchor) placeUnderAnchor(lineNode(p, anchor.id, anchor.experience?.id ?? null));
          else push(rows.byKind, kind, lineNode(p, item.id, null));
        }
        continue;
      }
      const experience = byEntry.get(item.id) ?? null;
      anchor = { id: item.id, experience };
      for (const p of lines) {
        // A mapped entry's first line is the experience's own folder. (An orphan bullet can share the item's id.)
        if (experience && p.id === item.id && p.listType === null) continue;
        if (isSkillsLine(p)) rows.skills.push(lineNode(p, null, null));
        else if (experience) push(rows.byExperience, experience.id, lineNode(p, item.id, experience.id));
        else push(rows.byKind, kind, lineNode(p, item.id, null));
      }
    }
  }
  return rows;
}

export function buildTree(
  memory: Memory,
  now: Date = new Date(),
  master: Resume | null = null,
  membership: MembershipState = {},
): TreeNode[] {
  const experiences = memory.experiences ?? [];
  const facts = memory.facts ?? [];
  const bullets = memory.saved_bullets ?? [];
  const profile = memory.profile;
  const entryOf = entryIdsOf(master, experiences);
  const rows = master ? resumeRows(master, experiences, membership.resumeIds ?? null, entryOf) : null;
  const entryFor = (e: Experience): string | null => entryOf.get(e.id) ?? e.entry_id ?? null;

  // A fact that copies a line of the resume (a bullet, or a detail line such as "GPA …" or "Relevant Coursework: …") is
  // that line's row, not a second one. A bullet link counts when the bullet is on the master (with no master, every
  // bullet link counts as one: its bullet is not shown anywhere else). Text is compared with normalizeForDedupe.
  const isMasterCopy = resumeCopyTest(master);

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
      onResume: isExperienceOnResume(e, membership, entryFor(e)),
      count: children.length,
      children,
    };
  };

  const byOrder = (a: Experience, b: Experience) =>
    Number(isExperienceOnResume(b, membership, entryFor(b))) - Number(isExperienceOnResume(a, membership, entryFor(a))) ||
    ms(b.updated_at) - ms(a.updated_at);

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
    folder("focus", [
      listFolder("strengths", profile?.priorities?.strengths ?? []),
      listFolder("gaps", profile?.priorities?.gaps ?? []),
    ]),
  );
  if (memory.day_summary?.trim()) {
    tree.push(folder("today", [{ type: "day-note", key: "day-note", text: memory.day_summary }]));
  }
  tree.push(listFolder("goals", profile?.goals ?? []));
  for (const kind of KIND_ORDER) {
    const node = kindFolder(kind);
    if (node) tree.push(node);
  }
  tree.push(listFolder("skills", profile?.skills ?? [], rows?.skills ?? []));
  tree.push(listFolder("avoid", profile?.avoid ?? []));
  return tree;
}

export function treeTexts(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  const walk = (n: TreeNode) => {
    switch (n.type) {
      case "folder":
        n.children.forEach(walk);
        return;
      case "experience":
        out.push(n.experience.title, n.experience.org ?? "", n.experience.dates ?? "", n.experience.location ?? "");
        n.children.forEach(walk);
        return;
      case "fact":
        out.push(n.fact.text);
        return;
      case "list-item":
      case "summary":
      case "day-note":
      case "resume-line":
        out.push(n.text);
        return;
      case "bullet":
        out.push(n.bullet.text);
        return;
    }
  };
  nodes.forEach(walk);
  return out;
}

export function hasNewFact(node: ExperienceNode): boolean {
  return node.children.some((c) => c.type === "fact" && c.isNew);
}

export function sectionIdFor(master: Resume | null, kind: ExperienceKind): string | null {
  if (!master) return null;
  const sections = outlineFromDoc(resumeDoc(master)).sections.filter((s) => isExperienceSection(s.title));
  return sections.find((s) => kindForSection(s.title) === kind)?.id ?? null;
}

export type MembershipTarget =
  | { kind: "experience"; experience: Experience; on: boolean; section_id: string | null; entry_id?: string | null }
  | { kind: "resume-bullet"; lineId: string; text: string; experience_id: string | null; on: boolean }
  | { kind: "saved-bullet"; bullet: SavedBullet; entry_id: string | null };

/**
 * What a click on a dot does. `disabled` explains why nothing happens. `change` is the document change (the bridge's
 * applyStructural, sent first) and the library change that goes with it (`then`, sent after it). An experience's library
 * change is sent by the bridge with its structural action, so `then` is null for it.
 */
export type MembershipDecision =
  | { type: "disabled"; reason: string }
  | { type: "change"; action: StructuralAction; then: MemoryPatch | null };

export function membershipTargetOf(
  node: TreeNode,
  ctx: { experiences: Experience[]; master: Resume | null; membership: MembershipState },
): MembershipTarget | null {
  const entryOf = entryIdsOf(ctx.master, ctx.experiences);
  const entryFor = (e: Experience): string | null => ctx.membership.pendingEntries?.get(e.id) ?? entryOf.get(e.id) ?? e.entry_id ?? null;
  switch (node.type) {
    case "experience":
      return {
        kind: "experience",
        experience: node.experience,
        on: node.onResume,
        section_id: sectionIdFor(ctx.master, node.experience.kind),
        entry_id: entryFor(node.experience),
      };
    case "resume-line": {
      if (!node.isBullet) return null;
      return {
        kind: "resume-bullet",
        lineId: node.lineId,
        text: node.text,
        experience_id: node.experience_id,
        on: node.onResume,
      };
    }
    case "bullet": {
      const experience = ctx.experiences.find((e) => e.id === node.bullet.experience_id);
      const entry_id = experience && isExperienceOnResume(experience, ctx.membership, entryFor(experience)) ? entryFor(experience) : null;
      return { kind: "saved-bullet", bullet: node.bullet, entry_id };
    }
    default:
      return null;
  }
}

/**
 * The bridge action and library patch for one click on a dot. Pure: the caller sends them.
 *   experience on    -> remove_entry (the bridge records the experience as off the resume, its bullets saved)
 *   experience off   -> add_entry into the section for its kind (the bridge records it on the resume)
 *   resume bullet on -> remove_bullet; the bridge's library side sends bullet.offResume (kept as a saved bullet of its
 *                       experience), and its Undo sends the inverse (bullet.unsave), so there is no `then` here
 *   saved bullet off -> add_bullet under its experience's entry, then PATCH bullet.toResume (leaves saved bullets)
 */
export function membershipDecision(target: MembershipTarget): MembershipDecision {
  switch (target.kind) {
    case "experience": {
      const { experience: e, on, section_id } = target;
      const entry_id = target.entry_id ?? e.entry_id ?? null;
      if (on) {
        if (!entry_id) return { type: "disabled", reason: "This experience is still being added to your resume. Try again in a moment." };
        return { type: "change", action: { type: "remove_entry", entry_id }, then: null };
      }
      if (!section_id) return { type: "disabled", reason: "Your resume has no section for this kind of experience." };
      return { type: "change", action: { type: "add_entry", section_id, experience_id: e.id }, then: null };
    }
    case "resume-bullet": {
      if (!target.on) return { type: "disabled", reason: "That line isn't on your resume." };
      if (!target.experience_id) {
        return { type: "disabled", reason: "This entry has no experience in About Me, so the bullet can't be kept there." };
      }
      return { type: "change", action: { type: "remove_bullet", bullet_id: target.lineId }, then: null };
    }
    case "saved-bullet": {
      if (!target.entry_id) return { type: "disabled", reason: "Put its experience on your resume first." };
      return {
        type: "change",
        action: { type: "add_bullet", entry_id: target.entry_id, text: target.bullet.text },
        then: { op: "bullet.toResume", saved_bullet_id: target.bullet.id, entry_id: target.entry_id },
      };
    }
  }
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

export const TEMP_ID_PREFIX = "tmp-";
const TEMP_ID = /"(tmp-[a-z0-9]+)"/g;

export function temporaryIdsIn(value: unknown): string[] {
  const found = new Set<string>();
  for (const m of JSON.stringify(value).matchAll(TEMP_ID)) found.add(m[1]);
  return [...found];
}

export function remapIds<T>(value: T, map: ReadonlyMap<string, string>): T {
  if (map.size === 0) return value;
  const text = JSON.stringify(value);
  let out = text;
  for (const [from, to] of map) out = out.split(`"${from}"`).join(`"${to}"`);
  return JSON.parse(out) as T;
}

export const MEMORY_CHANGED_EVENT = "tutor:memory-changed";
