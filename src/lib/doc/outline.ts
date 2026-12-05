import { flattenDoc } from "./model";
import { DEFAULT_FONT_SIZE_PT, type DocJSON, type DocText, type FlatParagraph } from "./types";
import type { Bullet, Item, Section } from "../types";

export type Outline = { header: { name: string; contact: string }; sections: Section[] };

const KNOWN_HEADINGS = new Set([
  "education", "experience", "work experience", "professional experience", "relevant experience", "research experience",
  "leadership", "leadership experience", "leadership & activities", "leadership and activities", "activities",
  "extracurricular activities", "projects", "skills", "technical skills", "skills & interests", "skills and interests",
  "additional information", "additional", "honors", "awards", "honors & awards", "honors and awards", "publications",
  "certifications", "volunteer", "volunteer experience", "community service", "interests", "summary", "profile",
  "objective", "coursework", "relevant coursework",
]);

const isList = (p: FlatParagraph) => p.listType !== null;
const isBlank = (p: FlatParagraph) => p.text.trim() === "";

export function headingKey(text: string): string {
  return text.trim().toLowerCase().replace(/:+$/, "").trim();
}

function isAllCaps(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  return letters.length >= 3 && letters.join("") === letters.join("").toUpperCase();
}

function runsOf(p: FlatParagraph): { bold: boolean; italic: boolean; size: number; length: number }[] {
  return (p.node.content ?? [])
    .filter((n): n is DocText => n.type === "text" && n.text.length > 0)
    .map((n) => {
      const style = (n.marks ?? []).find((m) => m.type === "textStyle");
      const pt = style?.type === "textStyle" ? parseFloat(style.attrs.fontSize ?? "") : NaN;
      return {
        bold: (n.marks ?? []).some((m) => m.type === "bold"),
        italic: (n.marks ?? []).some((m) => m.type === "italic"),
        size: Number.isFinite(pt) ? pt : DEFAULT_FONT_SIZE_PT,
        length: n.text.length,
      };
    });
}

function isCandidate(p: FlatParagraph): boolean {
  const t = p.text.trim();
  return !isList(p) && t.length >= 1 && t.length <= 40 && !p.text.includes("\t") && !t.endsWith(".");
}

export function isHeading(p: FlatParagraph): boolean {
  if (!isCandidate(p)) return false;
  const t = p.text.trim();
  if (p.node.attrs?.borderBottom === true) return true;
  if (isAllCaps(t)) return true;
  const key = headingKey(t);
  if (!KNOWN_HEADINGS.has(key)) return false;
  const runs = runsOf(p);
  if (runs.length && runs.every((r) => r.bold)) return true;
  return t.split(/\s+/).length <= 3;
}

function bodySize(all: FlatParagraph[]): number {
  const chars = new Map<number, number>();
  for (const r of all.flatMap((p) => runsOf(p))) chars.set(r.size, (chars.get(r.size) ?? 0) + r.length);
  let body = DEFAULT_FONT_SIZE_PT;
  let most = 0;
  for (const [size, n] of chars) if (n > most) [body, most] = [size, n];
  return body;
}

type Style = { rule: boolean; caps: boolean; bold: boolean; big: boolean; align: string };

function styleOf(p: FlatParagraph, body: number): Style {
  const runs = runsOf(p);
  return {
    rule: p.node.attrs?.borderBottom === true,
    caps: isAllCaps(p.text.trim()),
    bold: runs.length > 0 && runs.every((r) => r.bold),
    big: runs.some((r) => r.size > body),
    align: p.node.attrs?.textAlign ?? "left",
  };
}

const styleKey = (s: Style) => [s.rule, s.caps, s.bold, s.big, s.align].join("|");

/**
 * A line that shows a heading style by itself: a rule, or a known heading name set in capitals or a larger size.
 * A known name in bold alone does not count, since a bold entry title looks the same.
 */
function isConfidentHeading(p: FlatParagraph, body: number): boolean {
  if (!isCandidate(p)) return false;
  const s = styleOf(p, body);
  return s.rule || (KNOWN_HEADINGS.has(headingKey(p.text)) && (s.caps || s.big));
}

function majorityHeadingStyle(all: FlatParagraph[], body: number): Style | null {
  const headings = all.filter((p) => isHeading(p));
  const groups = new Map<string, { style: Style; count: number }>();
  for (const p of headings) {
    const style = styleOf(p, body);
    const key = styleKey(style);
    const group = groups.get(key) ?? { style, count: 0 };
    group.count++;
    groups.set(key, group);
  }
  for (const group of groups.values()) if (group.count >= 2 && group.count * 2 > headings.length) return group.style;
  return null;
}

/**
 * The heading test for one document. A rule always makes a heading. When the document has confident headings, a bold
 * or ALL CAPS line is a heading only if it is set in one of their styles: bold and caps are how entry titles look
 * too, so the document's own look decides ("Volunteer" in entry style stays an entry whatever its name). Every other
 * line gets the isHeading rules. A document with no confident heading also holds its isHeading lines to their
 * majority style, when they have one, as far as bold and caps go: a plain line keeps the isHeading rules.
 */
export function headingPredicate(doc: DocJSON): (p: FlatParagraph) => boolean {
  const all = flattenDoc(doc);
  const body = bodySize(all);
  const styles = new Set(all.filter((p) => isConfidentHeading(p, body)).map((p) => styleKey(styleOf(p, body))));
  if (styles.size === 0) {
    const heading = majorityHeadingStyle(all, body);
    return (p) => {
      if (!isHeading(p)) return false;
      if (!heading) return true;
      const s = styleOf(p, body);
      return s.rule || styleKey(s) === styleKey(heading) || (s.caps && heading.caps) || (!s.bold && !s.caps);
    };
  }
  return (p) => {
    if (!isCandidate(p)) return false;
    const s = styleOf(p, body);
    if (s.rule || styles.has(styleKey(s))) return true;
    if (s.bold || s.caps) return false;
    return isHeading(p);
  };
}

function joinsEntry(first: FlatParagraph, next: FlatParagraph): boolean {
  if (splitLine(first.text).tabbed || splitLine(next.text).tabbed) return true;
  const a = lookOf(first);
  const b = lookOf(next);
  return a.bold !== b.bold || a.italic !== b.italic || a.size !== b.size;
}

function lookOf(p: FlatParagraph): { bold: boolean; italic: boolean; size: number } {
  const runs = runsOf(p);
  return {
    bold: runs.length > 0 && runs.every((r) => r.bold),
    italic: runs.some((r) => r.italic),
    size: runs.reduce((most, r) => Math.max(most, r.size), 0),
  };
}

export function splitLine(text: string): { left: string; right: string; tabbed: boolean } {
  const at = text.indexOf("\t");
  if (at < 0) return { left: text.trim(), right: "", tabbed: false };
  return { left: text.slice(0, at).trim(), right: text.slice(at + 1).trim(), tabbed: true };
}

const isLabelLine = (text: string) => text.includes(": ");

function readHeader(lines: FlatParagraph[], isHead: (p: FlatParagraph) => boolean): { name: string; contact: string; used: number } {
  let i = 0;
  let name = "";
  if (lines.length && !isList(lines[0]) && !isHead(lines[0])) {
    name = lines[0].text.trim();
    i = 1;
  }
  const contact: string[] = [];
  while (i < lines.length && contact.length < 3 && !isList(lines[i]) && !isHead(lines[i])) {
    contact.push(lines[i].text.trim());
    i++;
  }
  return { name, contact: contact.join(" | "), used: i };
}

type Owner = { section?: string; item?: string };

/**
 * One walk over the document that yields both the outline and the paragraph membership of every section,
 * item and the header, so the two always agree.
 */
function analyze(doc: DocJSON): { outline: Outline; groups: Map<string, string[]> } {
  const all = flattenDoc(doc);
  const lines = all.filter((p) => !isBlank(p));
  const isHead = headingPredicate(doc);
  const head = readHeader(lines, isHead);
  const groups = new Map<string, string[]>([["header", []]]);
  const place = (id: string, owner: Owner) => {
    const keys = owner.item !== undefined || owner.section !== undefined
      ? [owner.section, owner.item].filter((k): k is string => k !== undefined)
      : ["header"];
    for (const k of keys) {
      let g = groups.get(k);
      if (!g) groups.set(k, (g = []));
      g.push(id);
    }
  };

  const sections: Section[] = [];
  let section: Section | undefined;
  let item: Item | undefined;
  let entryOpen: FlatParagraph | undefined;
  let owner: Owner = {};
  let lineIndex = -1;

  const ensureSection = (p: FlatParagraph): Section => {
    if (!section) {
      section = { id: p.id, title: "", items: [] };
      sections.push(section);
    }
    return section;
  };

  for (const p of all) {
    if (isBlank(p)) {
      place(p.id, owner);
      continue;
    }
    lineIndex++;
    if (lineIndex < head.used) {
      owner = {};
      place(p.id, owner);
      continue;
    }

    if (isList(p)) {
      const sec = ensureSection(p);
      if (!item) {
        item = { id: p.id, title: "", subtitle: "", location: "", dates: "", bullets: [] };
        sec.items.push(item);
      }
      const bullet: Bullet = { id: p.id, text: p.text.trim() };
      item.bullets.push(bullet);
      entryOpen = undefined;
    } else if (isHead(p)) {
      section = { id: p.id, title: p.text.trim(), items: [] };
      sections.push(section);
      item = undefined;
      entryOpen = undefined;
    } else {
      const sec = ensureSection(p);
      const { left, right, tabbed } = splitLine(p.text);
      if (item && entryOpen && item.bullets.length === 0 && joinsEntry(entryOpen, p)) {
        item.subtitle = left;
        item.dates = right;
        entryOpen = undefined;
      } else {
        item = { id: p.id, title: left, subtitle: "", location: right, dates: "", bullets: [] };
        sec.items.push(item);
        entryOpen = tabbed || !isLabelLine(p.text) ? p : undefined;
      }
    }
    owner = { section: section?.id, item: item?.id };
    place(p.id, owner);
  }

  return { outline: { header: { name: head.name, contact: head.contact }, sections }, groups };
}

export function outlineFromDoc(doc: DocJSON): Outline {
  return analyze(doc).outline;
}

export function outlineGroups(doc: DocJSON): Map<string, string[]> {
  return analyze(doc).groups;
}
