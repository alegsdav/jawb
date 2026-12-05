import type { JobOnlyAction, TutorAction } from "./actions";
import { membersOf, toEntry } from "./docOps";
import { headingKey, outlineFromDoc, type Outline } from "../doc/outline";
import {
  buildDoc, flattenDoc, insertParagraphsAfter, paragraph, removeParagraphs, setParagraphText, type FlatEntry,
} from "../doc/model";
import type { DocJSON, DocParagraph, FlatParagraph, ParagraphAttrs } from "../doc/types";
import type { Resume } from "../types";
import { resumeDoc, withDoc } from "../resume";

export type JobAction = Extract<TutorAction, { type: JobOnlyAction }>;
export type JobOpResult = { resume: Resume; inserted: string[]; removed: string[]; previous: DocJSON };

export class JobOpError extends Error {}

const SKILLS_HEADINGS = new Set(["skills", "technical skills", "skills & interests", "skills and interests"]);

const CONTACT_RE = /@|https?:|www\.|linkedin|github|\d{3}\D{0,3}\d{3}\D{0,3}\d{4}|[•|·]/i;

export const looksLikeContact = (text: string): boolean => CONTACT_RE.test(text);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Span = { id: string; title: string; start: number; end: number };

function sectionSpans(flat: FlatParagraph[], outline: Outline): Span[] {
  const heads = outline.sections
    .filter((s) => s.title !== "")
    .map((s) => ({ id: s.id, title: s.title, start: flat.findIndex((p) => p.id === s.id) }));
  return heads.map((h, k) => ({ ...h, end: heads[k + 1]?.start ?? flat.length }));
}

const itemWithBullet = (outline: Outline, bulletId: string) =>
  outline.sections.flatMap((s) => s.items).find((item) => item.bullets.some((b) => b.id === bulletId));

const itemWithId = (outline: Outline, entryId: string) =>
  outline.sections.flatMap((s) => s.items).find((item) => item.id === entryId);

function appendText(node: DocParagraph, suffix: string): DocParagraph {
  const content = [...(node.content ?? [])];
  const last = content[content.length - 1];
  if (last?.type === "text" && !last.marks?.some((m) => m.type === "link")) {
    content[content.length - 1] = { ...last, text: last.text + suffix };
  } else {
    content.push({ type: "text", text: suffix });
  }
  return { ...node, content };
}

function paragraphLike(p: FlatParagraph | undefined): Partial<ParagraphAttrs> {
  if (!p) return {};
  const { textAlign, spaceBefore, spaceAfter, lineHeight, tabStops } = p.node.attrs;
  return { textAlign, spaceBefore, spaceAfter, lineHeight, tabStops };
}

export function applyJobAction(resume: Resume, action: JobAction): JobOpResult {
  const doc = resumeDoc(resume);
  const done = (next: DocJSON, inserted: string[] = [], removed: string[] = []): JobOpResult => ({
    resume: withDoc(resume, next),
    inserted,
    removed,
    previous: doc,
  });

  switch (action.type) {
    case "swap_bullet": {
      if (!itemWithBullet(outlineFromDoc(doc), action.bullet_id)) throw new JobOpError("That bullet is not on this copy.");
      const entries = flattenDoc(doc).map((p): FlatEntry =>
        p.id === action.bullet_id
          ? { ...toEntry(p), node: paragraph(action.text, { attrs: p.node.attrs }) }
          : toEntry(p),
      );
      return done(buildDoc(entries));
    }

    case "move_section": {
      const flat = flattenDoc(doc);
      const spans = sectionSpans(flat, outlineFromDoc(doc));
      const at = spans.findIndex((s) => s.id === action.section_id);
      if (at < 0) throw new JobOpError("That section is not on this copy.");
      const to = action.direction === "up" ? at - 1 : at + 1;
      if (to < 0) throw new JobOpError("That section is already at the top.");
      if (to >= spans.length) throw new JobOpError("That section is already at the bottom.");
      const [first, second] = to < at ? [spans[to], spans[at]] : [spans[at], spans[to]];
      const order = [
        ...flat.slice(0, first.start),
        ...flat.slice(second.start, second.end),
        ...flat.slice(first.start, first.end),
        ...flat.slice(second.end),
      ];
      return done(buildDoc(order.map(toEntry)));
    }

    case "add_skill": {
      const skill = action.text.trim();
      if (!skill) throw new JobOpError("Name the skill to add.");
      const flat = flattenDoc(doc);
      const skills = sectionSpans(flat, outlineFromDoc(doc)).find((s) => SKILLS_HEADINGS.has(headingKey(s.title)));
      const lines = skills ? flat.slice(skills.start + 1, skills.end).filter((p) => p.text.trim() !== "") : [];
      const target = lines.find((p) => p.text.includes(":")) ?? lines[0];
      if (!target) throw new JobOpError("This copy has no Skills section to add it to.");
      const present = new RegExp(`(?<!\\w)${escapeRegExp(skill)}(?!\\w)`, "i");
      if (lines.some((p) => present.test(p.text))) throw new JobOpError(`${skill} is already in your skills.`);
      const separator = target.text.trim().endsWith(":") ? " " : ", ";
      const entries = flat.map((p): FlatEntry =>
        p.id === target.id ? { ...toEntry(p), node: appendText(p.node, separator + skill) } : toEntry(p),
      );
      return done(buildDoc(entries));
    }

    case "set_headline": {
      const flat = flattenDoc(doc);
      const spans = sectionSpans(flat, outlineFromDoc(doc));
      const headerEnd = spans[0]?.start ?? flat.length;
      const header = flat.slice(0, headerEnd).filter((p) => p.listType === null && p.text.trim() !== "");
      const last: FlatParagraph | undefined = header[header.length - 1];
      if (last && header.length >= 3 && !looksLikeContact(last.text)) {
        return done(setParagraphText(doc, last.id, action.text));
      }
      const node = paragraph(action.text, { attrs: paragraphLike(last) });
      const entry: FlatEntry = { node, listType: null, depth: 0, bullet: false };
      return done(insertParagraphsAfter(doc, last?.id ?? null, [entry]), [node.attrs.id]);
    }

    case "cut": {
      const outline = outlineFromDoc(doc);
      const ids = new Set<string>();
      for (const target of action.targets) {
        if ("bullet_id" in target) {
          if (!itemWithBullet(outline, target.bullet_id)) throw new JobOpError("That bullet is not on this copy.");
          ids.add(target.bullet_id);
        } else {
          const item = itemWithId(outline, target.entry_id);
          if (!item) throw new JobOpError("That entry is not on this copy.");
          for (const p of membersOf(doc, item.id)) ids.add(p.id);
        }
      }
      return done(removeParagraphs(doc, ids), [], [...ids]);
    }
  }
}

export function jobActionNote(action: JobAction, before: Resume): string {
  const outline = outlineFromDoc(resumeDoc(before));
  switch (action.type) {
    case "swap_bullet":
      return `Swapped a bullet in ${itemWithBullet(outline, action.bullet_id)?.title || "an entry"}`;
    case "move_section": {
      const section = outline.sections.find((s) => s.id === action.section_id);
      return `Moved ${section?.title || "a section"} ${action.direction}`;
    }
    case "add_skill":
      return `Added ${action.text.trim()} to Skills`;
    case "set_headline":
      return "Set the headline";
    case "cut": {
      const [only] = action.targets;
      if (action.targets.length === 1 && only && "entry_id" in only) {
        return `Cut ${itemWithId(outline, only.entry_id)?.title || "an entry"}`;
      }
      const n = action.targets.length;
      return `Cut ${n} ${n === 1 ? "line" : "lines"}`;
    }
  }
}
