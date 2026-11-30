/**
 * The About Me tree (spec §5 D): a pure function from the student's Memory to the folder/file tree the
 * About Me tab draws. No React, no I/O; the component adds open/closed state and editing on top.
 *
 * Shape: top-level folders in display order. Kind folders (Projects, Work, ...) hold experience folders; an
 * experience folder holds its facts and saved bullets as files. Facts with no experience go in Other, under an
 * "Other things you've told me" folder. Empty kind folders are hidden except Projects and Work. Field values that may be missing at
 * runtime (experience_id, entry_id) are read as null.
 */
import type { Fact } from "../types";
import type { Experience, ExperienceKind, Memory, SavedBullet } from "./types";
import type { MemoryPatch } from "./api-contract";

/** A fact the tutor saved less than this long ago shows the "New" pill. */
export const NEW_FACT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Allowance for a server clock that runs slightly ahead of the browser's. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export type ListKey = "goals" | "skills" | "avoid";

/** Folder ids: the profile summary, the three list folders, the five kind folders, and Unsorted. */
export type FolderId = "summary" | ListKey | ExperienceKind | "unsorted";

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

export type TreeNode = FolderNode | ExperienceNode | SummaryNode | ListItemNode | FactNode | BulletNode;

export const FOLDER_LABEL: Record<FolderId, string> = {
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

/** Builds the About Me tree for a Memory. `now` decides which tutor facts show the "New" pill. */
export function buildTree(memory: Memory, now: Date = new Date()): TreeNode[] {
  const experiences = memory.experiences ?? [];
  const facts = memory.facts ?? [];
  const bullets = memory.saved_bullets ?? [];
  const profile = memory.profile;

  const known = new Set(experiences.map((e) => e.id));
  const factsByExperience = new Map<string, Fact[]>();
  const looseFacts: Fact[] = [];
  for (const f of facts) {
    // A fact with a bullet_id mirrors a resume bullet that is already on the page, so it is not listed twice.
    if (f.bullet_id) continue;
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

  const listFolder = (list: ListKey, items: string[]): FolderNode =>
    folder(
      list,
      items.map((text, index) => ({ type: "list-item", key: `${list}:${index}`, list, index, text })),
    );

  const kindFolder = (kind: ExperienceKind): FolderNode | null => {
    const children: TreeNode[] = experiences
      .filter((e) => e.kind === kind)
      .sort(byOrder)
      .map(experienceNode);
    if (kind === "other" && looseFacts.length > 0) {
      children.push(folder("unsorted", [...looseFacts].sort(byCreated).map(factNode)));
    }
    if (children.length === 0 && !ALWAYS_SHOWN_KINDS.includes(kind)) return null;
    return folder(kind, children);
  };

  const tree: TreeNode[] = [
    folder("summary", [{ type: "summary", key: "summary", text: profile?.summary ?? "" }]),
    listFolder("goals", profile?.goals ?? []),
  ];
  for (const kind of KIND_ORDER) {
    const node = kindFolder(kind);
    if (node) tree.push(node);
  }
  tree.push(listFolder("skills", profile?.skills ?? []));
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
