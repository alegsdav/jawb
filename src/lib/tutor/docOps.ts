/**
 * Structural edits to the master resume (v2.5 §2): the pure operations behind the tutor's add/replace/remove/move
 * entry, bullet and entry-detail actions, and the About Me library moves that go with them.
 *
 * Every function is pure: it takes the resume and returns a new one; the caller (the resume page's DocBridge) applies it
 * as one undoable document step. Entries and bullets are found in the flat document by the outline (outlineFromDoc,
 * outlineGroups), so the ids are paragraph ids and every result is what the outline derives from the new document.
 */
import type { StructuralAction } from "./actions";
import type { MemoryPatch } from "./api-contract";
import type { Experience, SavedBullet } from "./types";
import type { Resume } from "../types";
import {
  buildDoc, flattenDoc, insertParagraphsAfter, newId, paragraph, removeParagraphs, setParagraphText,
  type FlatEntry,
} from "../doc/model";
import { outlineFromDoc, outlineGroups, splitLine, type Outline } from "../doc/outline";
import type { DocBlock, DocJSON, DocMark, DocParagraph, FlatParagraph } from "../doc/types";
import { resumeDoc, withDoc } from "../resume";

/** What the library knows when an operation runs: the student's experiences and saved bullets. */
export type DocOpContext = {
  experiences: Experience[];
  savedBullets: SavedBullet[];
};

/**
 * A change to About Me that goes with a document change (decision 2: nothing is lost). Each one maps to one memory
 * op (see libraryPatchOps), so the server records the membership; the text of a bullet moves with it.
 *
 *   - experience.offResume: an entry left the resume; its experience is kept, and its bullets become saved bullets
 *     (`bullets` is their text, in order).
 *   - experience.toResume: an experience went onto the resume at `entry_id` (a new entry, or a clone of one).
 *   - bullet.toResume: a saved bullet was put on the resume as `bullet_id` under `entry_id`.
 *   - bullet.offResume: a resume bullet left the resume and was kept as a saved bullet of `experience_id`.
 */
export type LibraryUpdate =
  | { op: "experience.offResume"; experience_id: string; bullets: string[] }
  | { op: "experience.toResume"; experience_id: string; entry_id: string }
  | { op: "bullet.toResume"; saved_bullet_id: string; entry_id: string; bullet_id: string }
  | { op: "bullet.offResume"; bullet_id: string; experience_id: string; text: string };

/**
 * The result of one structural operation. `inserted` and `removed` are paragraph ids (of the new and the old document).
 * `previous` is the document before the operation: applying it again undoes the operation (the bridge's Undo).
 */
export type DocOpResult = {
  resume: Resume;
  inserted: string[];
  removed: string[];
  library: LibraryUpdate[];
  previous: DocJSON;
};

/**
 * The paragraphs of an entry, cloned from an existing entry in a section so a new one has the same look (decision 3):
 * same paragraph structure, marks, tab stops and right-aligned dates. Ids are fresh; the text is the template's, for
 * the caller to replace with placeholders. Empty when the resume has no entry to copy.
 */
export type EntryTemplate = { blocks: DocBlock[] };

/** The placeholder text of a new bullet (decision 3). */
export const NEW_BULLET_TEXT = "[What you built — the result]";
/** The placeholder for dates that are not known yet. */
export const UNKNOWN_DATES = "[dates]";

// ---------- helpers ----------

type Located = { section: Outline["sections"][number]; item: Outline["sections"][number]["items"][number] };

/** The paragraph with a fresh id (the same node otherwise: marks, attrs such as tab stops, list membership). */
const freshNode = (node: DocParagraph): DocParagraph => ({ ...node, attrs: { ...node.attrs, id: newId() } });

/** A paragraph node with `text`, keeping its marks (the first run's marks; the part after a tab takes the tab's). */
function retext(node: DocParagraph, text: string): DocParagraph {
  const doc = setParagraphText({ type: "doc", content: [node] }, node.attrs.id, text);
  return doc.content[0] as DocParagraph;
}

const toEntry = (p: FlatParagraph): FlatEntry => ({
  node: p.node,
  listType: p.listType,
  ...(p.listAttrs ? { listAttrs: p.listAttrs } : {}),
  depth: p.depth,
  bullet: p.bullet,
});

/** A flat entry for `p` with `text` and a fresh id, in the same list and depth as `p`. */
const placeLike = (p: FlatParagraph, text: string): FlatEntry => ({
  ...toEntry(p),
  node: retext(freshNode(p.node), text),
});

/** The paragraphs of a flat list that belong to one entry or section (its ids, in document order). */
function membersOf(doc: DocJSON, key: string): FlatParagraph[] {
  const ids = new Set(outlineGroups(doc).get(key) ?? []);
  return flattenDoc(doc).filter((p) => ids.has(p.id));
}

const lastOf = <T,>(xs: T[]): T | undefined => xs[xs.length - 1];

function locateEntry(outline: Outline, entryId: string): Located {
  for (const section of outline.sections) {
    for (const item of section.items) if (item.id === entryId) return { section, item };
  }
  throw new Error(`Entry ${entryId} is not on the resume`);
}

function locateBullet(outline: Outline, bulletId: string): Located & { bullet: { id: string; text: string } } {
  for (const section of outline.sections) {
    for (const item of section.items) {
      const bullet = item.bullets.find((b) => b.id === bulletId);
      if (bullet) return { section, item, bullet };
    }
  }
  throw new Error(`Bullet ${bulletId} is not on the resume`);
}

function experienceOf(ctx: DocOpContext, id: string): Experience {
  const exp = ctx.experiences.find((e) => e.id === id);
  if (!exp) throw new Error(`Experience ${id} is not in the library`);
  return exp;
}

/** The experience whose entry is this entry on the resume (null when the entry is not linked to one). */
function linkedExperience(ctx: DocOpContext, entryId: string): Experience | null {
  return ctx.experiences.find((e) => e.entry_id === entryId) ?? null;
}

/** Splits a line the way the outline does (at its tab), or at " | " for a line laid out that way. */
function splitLayout(text: string): { left: string; right: string } {
  if (text.includes("\t")) {
    const { left, right } = splitLine(text);
    return { left, right };
  }
  const at = text.indexOf(" | ");
  if (at >= 0) return { left: text.slice(0, at).trim(), right: text.slice(at + 3).trim() };
  return { left: text.trim(), right: "" };
}

/**
 * A line's text with `left` and `right` laid out the way `template` is: a tab, or " | " when it uses that. A plain
 * template gets a tab, so a location or dates go to the right margin as on the rest of the resume.
 */
function joinLine(template: string, left: string, right: string): string {
  if (!right) return left;
  if (!template.includes("\t") && template.includes(" | ")) return `${left} | ${right}`;
  return `${left}\t${right}`;
}

/** The paragraphs of a section's entry as blocks with fresh ids (the template of a new entry). */
function templateBlocks(members: FlatParagraph[]): DocBlock[] {
  return buildDoc(members.map((p) => toEntry({ ...p, node: freshNode(p.node) }))).content;
}

/** A plain entry for a resume with nothing to copy: title, subtitle, one bulleted line. */
function defaultBlocks(): DocBlock[] {
  return [
    paragraph(""),
    paragraph(""),
    { type: "bulletList", content: [{ type: "listItem", content: [paragraph("")] }] },
  ];
}

/**
 * The new entry's paragraphs: the template's structure (title line, subtitle line, bullets, trailing spacing) with the
 * experience's text. Title, org and location come from the library; dates are the experience's, or [dates]; two
 * bullets of placeholder text. Ids are fresh.
 */
function entryFromTemplate(blocks: DocBlock[], exp: Experience): FlatEntry[] {
  const flat = flattenDoc({ type: "doc", content: blocks.length ? blocks : defaultBlocks() });
  const content = flat.filter((p) => p.text.trim() !== "");
  const firstBullet = content.findIndex((p) => p.listType !== null);
  const head = content.slice(0, firstBullet < 0 ? content.length : firstBullet).filter((p) => p.listType === null);
  const titleT = head[0];
  const subT = head[1];
  const bulletT: FlatParagraph = content.find((p) => p.listType !== null) ?? {
    id: "", node: paragraph(""), text: "", listType: "bulletList", depth: 1, bullet: true,
  };
  const lastContent = lastOf(content);
  const trailing = lastContent ? flat.slice(flat.indexOf(lastContent) + 1) : [];

  const out: FlatEntry[] = [];
  out.push(
    titleT
      ? placeLike(titleT, joinLine(titleT.text, exp.title, exp.location ?? ""))
      : { node: paragraph(joinLine("", exp.title, exp.location ?? "")), listType: null, depth: 0, bullet: false },
  );
  const org = exp.org ?? "";
  const dates = exp.dates?.trim() || UNKNOWN_DATES;
  if (subT) out.push(placeLike(subT, joinLine(subT.text, org, dates)));
  else if (org || exp.dates) out.push({ node: paragraph(joinLine("", org, dates)), listType: null, depth: 0, bullet: false });
  out.push(placeLike(bulletT, NEW_BULLET_TEXT), placeLike(bulletT, NEW_BULLET_TEXT));
  for (const p of trailing) out.push(placeLike(p, ""));
  return out;
}

/** The text of an entry's bullets, in order (the saved-bullet texts an entry leaves with). */
const bulletTexts = (members: FlatParagraph[]): string[] =>
  members.filter((p) => p.listType !== null && p.text.trim() !== "").map((p) => p.text.trim());

// ---------- the operations ----------

/**
 * The paragraphs of an entry, cloned from an existing entry in a section so a new one has the same look (decision 3):
 * the section's first entry, or any entry when the section has none. Blocks with fresh ids and the template's text.
 */
export function cloneEntryTemplate(resume: Resume, section_id: string): EntryTemplate {
  const doc = resumeDoc(resume);
  const outline = outlineFromDoc(doc);
  const section = outline.sections.find((s) => s.id === section_id);
  const item = section?.items[0] ?? outline.sections.flatMap((s) => s.items)[0];
  if (!item) return { blocks: [] };
  return { blocks: templateBlocks(membersOf(doc, item.id)) };
}

/**
 * Applies one structural action to the resume and reports what changed and what About Me must follow.
 *
 * Rules the bodies implement (see docs/specs/tutor-v2.5.md §1):
 *   - add_entry, replace_entry, remove_entry, move_entry: whole entries; a removed entry's experience is kept and its
 *     bullets become saved bullets (library: experience.offResume). replace_entry also brings the new experience on.
 *   - add_bullet, remove_bullet, reorder_bullets, edit_entry: bullets and entry details. A removed bullet goes to the
 *     library (bullet.offResume).
 *   - The action must already be valid for this resume (validateAction); an id not on the resume throws.
 */
export function applyDocOp(resume: Resume, action: StructuralAction, ctx: DocOpContext): DocOpResult {
  const doc = resumeDoc(resume);
  const outline = outlineFromDoc(doc);
  const done = (next: DocJSON, inserted: string[], removed: string[], library: LibraryUpdate[]): DocOpResult => ({
    resume: withDoc(resume, next),
    inserted,
    removed,
    library,
    previous: doc,
  });

  switch (action.type) {
    case "add_entry": {
      const exp = experienceOf(ctx, action.experience_id);
      const section = outline.sections.find((s) => s.id === action.section_id);
      if (!section) throw new Error(`Section ${action.section_id} is not on the resume`);
      let anchor: FlatParagraph | undefined;
      if (action.after_entry_id) {
        const at = locateEntry(outline, action.after_entry_id);
        if (at.section.id !== section.id) throw new Error("The entry is not in that section");
        anchor = lastOf(membersOf(doc, at.item.id));
      } else {
        const members = membersOf(doc, section.id);
        anchor = lastOf(members.filter((p) => p.text.trim() !== "")) ?? lastOf(members);
      }
      if (!anchor) throw new Error("The section has no place to add to");
      const entries = entryFromTemplate(cloneEntryTemplate(resume, section.id).blocks, exp);
      const inserted = entries.map((e) => e.node.attrs.id);
      return done(insertParagraphsAfter(doc, anchor.id, entries), inserted, [], [
        { op: "experience.toResume", experience_id: exp.id, entry_id: inserted[0] },
      ]);
    }

    case "replace_entry": {
      const exp = experienceOf(ctx, action.experience_id);
      const { item } = locateEntry(outline, action.entry_id);
      const old = membersOf(doc, item.id);
      // The old entry is the template: the new one keeps exactly its look.
      const entries = entryFromTemplate(templateBlocks(old), exp);
      const inserted = entries.map((e) => e.node.attrs.id);
      const oldIds = old.map((p) => p.id);
      const next = removeParagraphs(insertParagraphsAfter(doc, oldIds[oldIds.length - 1], entries), oldIds);
      const library: LibraryUpdate[] = [];
      const previousExp = linkedExperience(ctx, item.id);
      if (previousExp) library.push({ op: "experience.offResume", experience_id: previousExp.id, bullets: bulletTexts(old) });
      library.push({ op: "experience.toResume", experience_id: exp.id, entry_id: inserted[0] });
      return done(next, inserted, oldIds, library);
    }

    case "remove_entry": {
      const { item } = locateEntry(outline, action.entry_id);
      const old = membersOf(doc, item.id);
      const ids = old.map((p) => p.id);
      const library: LibraryUpdate[] = [];
      const previousExp = linkedExperience(ctx, item.id);
      if (previousExp) library.push({ op: "experience.offResume", experience_id: previousExp.id, bullets: bulletTexts(old) });
      return done(removeParagraphs(doc, ids), [], ids, library);
    }

    case "move_entry": {
      const { section, item } = locateEntry(outline, action.entry_id);
      const at = section.items.findIndex((i) => i.id === item.id);
      const to = action.direction === "up" ? at - 1 : at + 1;
      if (to < 0 || to >= section.items.length) throw new Error(`The entry is already at the ${action.direction === "up" ? "top" : "bottom"}`);
      // The two entries are neighbours: one contiguous run of paragraphs. Swap the runs.
      const [first, second] = action.direction === "up"
        ? [section.items[to], item]
        : [item, section.items[to]];
      const firstMembers = membersOf(doc, first.id);
      const secondMembers = membersOf(doc, second.id);
      const flat = flattenDoc(doc);
      const start = flat.findIndex((p) => p.id === firstMembers[0].id);
      const run = [...firstMembers, ...secondMembers].map((p) => p.id);
      if (start < 0 || flat.slice(start, start + run.length).map((p) => p.id).join() !== run.join()) {
        throw new Error("The entries are not next to each other");
      }
      const entries = flat.map(toEntry);
      [...secondMembers, ...firstMembers].forEach((p, k) => {
        entries[start + k] = toEntry(p);
      });
      return done(buildDoc(entries), [], [], []);
    }

    case "add_bullet": {
      const { item } = locateEntry(outline, action.entry_id);
      const members = membersOf(doc, item.id);
      const bullets = members.filter((p) => p.listType !== null);
      let anchor: FlatParagraph | undefined;
      if (action.after_bullet_id) {
        anchor = bullets.find((b) => b.id === action.after_bullet_id);
        if (!anchor) throw new Error("after_bullet_id is not a bullet of that entry");
      } else {
        anchor = lastOf(bullets) ?? lastOf(members.filter((p) => p.text.trim() !== "")) ?? lastOf(members);
      }
      if (!anchor) throw new Error("The entry has no place for a bullet");
      const style = lastOf(bullets);
      const bulletEntry: FlatEntry = {
        node: paragraph(action.text, {
          ...(style ? { marks: firstMarks(style.node) } : {}),
          attrs: { id: newId() },
        }),
        listType: anchor.listType ?? "bulletList",
        ...(anchor.listType !== null && anchor.listAttrs ? { listAttrs: anchor.listAttrs } : {}),
        depth: anchor.listType !== null ? anchor.depth : 1,
        bullet: true,
      };
      const inserted = [bulletEntry.node.attrs.id];
      return done(insertParagraphsAfter(doc, anchor.id, [bulletEntry]), inserted, [], []);
    }

    case "remove_bullet": {
      const { item, bullet } = locateBullet(outline, action.bullet_id);
      const library: LibraryUpdate[] = [];
      const exp = linkedExperience(ctx, item.id);
      if (exp) library.push({ op: "bullet.offResume", bullet_id: bullet.id, experience_id: exp.id, text: bullet.text });
      return done(removeParagraphs(doc, [bullet.id]), [], [bullet.id], library);
    }

    case "reorder_bullets": {
      const { item } = locateEntry(outline, action.entry_id);
      const current = item.bullets.map((b) => b.id);
      if (current.length !== action.bullet_ids.length || !current.every((id) => action.bullet_ids.includes(id))) {
        throw new Error("reorder_bullets must name exactly the entry's bullets");
      }
      const flat = flattenDoc(doc);
      const byId = new Map(flat.map((p) => [p.id, p] as const));
      const slots = flat.map((p, i) => (current.includes(p.id) ? i : -1)).filter((i) => i >= 0);
      const entries = flat.map(toEntry);
      slots.forEach((slot, k) => {
        entries[slot] = toEntry(byId.get(action.bullet_ids[k])!);
      });
      return done(buildDoc(entries), [], [], []);
    }

    case "edit_entry": {
      const { item } = locateEntry(outline, action.entry_id);
      if (action.title === undefined && action.location === undefined && action.org === undefined && action.dates === undefined) {
        throw new Error("edit_entry changes nothing");
      }
      const members = membersOf(doc, item.id);
      const content = members.filter((p) => p.text.trim() !== "");
      const firstBullet = content.findIndex((p) => p.listType !== null);
      const head = content.slice(0, firstBullet < 0 ? content.length : firstBullet).filter((p) => p.listType === null);
      const title = head[0] ?? content[0];
      if (!title) throw new Error("The entry has no title line");
      let next = doc;
      const inserted: string[] = [];
      if (action.title !== undefined || action.location !== undefined) {
        const cur = splitLayout(title.text);
        const text = joinLine(title.text, action.title ?? cur.left, action.location ?? cur.right);
        next = setParagraphText(next, title.id, text);
        inserted.push(title.id);
      }
      if (action.org !== undefined || action.dates !== undefined) {
        const sub = head[1];
        if (sub) {
          const cur = splitLayout(sub.text);
          next = setParagraphText(next, sub.id, joinLine(sub.text, action.org ?? cur.left, action.dates ?? cur.right));
          inserted.push(sub.id);
        } else {
          const subId = newId();
          const text = joinLine("", action.org ?? "", action.dates ?? "");
          const line: FlatEntry = { node: paragraph(text, { attrs: { id: subId } }), listType: null, depth: 0, bullet: false };
          next = insertParagraphsAfter(next, title.id, [line]);
          inserted.push(subId);
        }
      }
      return done(next, inserted, [], []);
    }
  }
}

/** The marks of a paragraph's first text run (a new bullet takes the marks of the bullet it follows). */
function firstMarks(node: DocParagraph): DocMark[] | undefined {
  const run = (node.content ?? []).find((n) => n.type === "text");
  return run && run.type === "text" ? run.marks : undefined;
}

/**
 * The memory ops that record a library change (see LibraryUpdate). `undo` gives the ops that put the library back
 * (an experience that came off comes back on, and the other way round). Bullet moves are not reversed here: the saved
 * bullet's id is only known to the server, so an undo of a bullet move leaves the library as the server has it.
 */
export function libraryPatchOps(updates: LibraryUpdate[], opts: { undo?: boolean } = {}): MemoryPatch[] {
  const out: MemoryPatch[] = [];
  for (const u of updates) {
    if (u.op === "experience.offResume") {
      out.push(opts.undo ? { op: "experience.toResume", id: u.experience_id } : { op: "experience.offResume", id: u.experience_id });
    } else if (u.op === "experience.toResume") {
      out.push(opts.undo ? { op: "experience.offResume", id: u.experience_id } : { op: "experience.toResume", id: u.experience_id });
    } else if (!opts.undo) {
      out.push(
        u.op === "bullet.toResume"
          ? { op: "bullet.toResume", saved_bullet_id: u.saved_bullet_id, entry_id: u.entry_id }
          : { op: "bullet.offResume", bullet_id: u.bullet_id, experience_id: u.experience_id },
      );
    }
  }
  // An undo runs the experience ops in reverse order, so a replace's pair comes back in the order it went out.
  return opts.undo ? out.reverse() : out;
}

/**
 * The chat note for an applied structural action, for the Undo toast ("Swapped CardSniffer → Parking App"). Reads
 * the titles from `before`, the resume as it was (the entry may be gone after the change).
 */
export function structuralNote(action: StructuralAction, before: Resume, ctx: DocOpContext): string {
  const outline = outlineFromDoc(resumeDoc(before));
  const titleOf = (entryId: string): string => {
    for (const s of outline.sections) for (const it of s.items) if (it.id === entryId) return it.title || "an entry";
    return "an entry";
  };
  const expTitle = (id: string): string => ctx.experiences.find((e) => e.id === id)?.title ?? "an experience";
  switch (action.type) {
    case "add_entry":
      return `Added ${expTitle(action.experience_id)}`;
    case "replace_entry":
      return `Swapped ${titleOf(action.entry_id)} → ${expTitle(action.experience_id)}`;
    case "remove_entry":
      return `Removed ${titleOf(action.entry_id)}`;
    case "move_entry":
      return `Moved ${titleOf(action.entry_id)} ${action.direction}`;
    case "add_bullet":
      return `Added a bullet to ${titleOf(action.entry_id)}`;
    case "remove_bullet": {
      const found = (() => {
        for (const s of outline.sections) for (const it of s.items) if (it.bullets.some((b) => b.id === action.bullet_id)) return it;
        return null;
      })();
      return `Removed a bullet from ${found ? found.title || "an entry" : "an entry"}`;
    }
    case "reorder_bullets":
      return `Reordered the bullets in ${titleOf(action.entry_id)}`;
    case "edit_entry":
      return `Updated ${titleOf(action.entry_id)}`;
  }
}
