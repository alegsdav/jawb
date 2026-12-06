/**
 * Pure, immutable helpers over the resume document (DocJSON, see ./types). No TipTap, no DOM.
 * Inputs are never mutated; every helper returns new objects (or the same object when nothing changes).
 */
import {
  LIST_NUMBER_TYPES,
  clampIndentPt,
  type DocBlock,
  type DocInline,
  type DocJSON,
  type DocList,
  type DocListItem,
  type DocMark,
  type DocParagraph,
  type DocText,
  type FlatParagraph,
  type ListAttrs,
  type ListNumberType,
  type ParagraphAttrs,
  type TabStop,
  type TabStopAlign,
  MAX_TAB_STOPS,
  TAB_STOP_MAX_PT,
} from "./types";

export const newId = (): string => {
  let s = "";
  while (s.length < 8) s += Math.random().toString(36).slice(2);
  return s.slice(0, 8);
};

export type FlatEntry = {
  node: DocParagraph;
  listType: FlatParagraph["listType"];
  listAttrs?: ListAttrs;
  depth: number;
  bullet: boolean;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isText = (n: DocInline | undefined): n is DocText => n?.type === "text";

function copyMarks(marks: DocMark[]): DocMark[] {
  return JSON.parse(JSON.stringify(marks)) as DocMark[];
}

function textNode(text: string, marks?: DocMark[]): DocText {
  return marks?.length ? { type: "text", text, marks: copyMarks(marks) } : { type: "text", text };
}

function inlineFromText(text: string, marksFor: (afterTab: boolean) => DocMark[] | undefined): DocInline[] {
  const out: DocInline[] = [];
  let buf = "";
  let afterTab = false;
  const flush = () => {
    if (buf) out.push(textNode(buf, marksFor(afterTab)));
    buf = "";
  };
  for (const ch of text) {
    if (ch === "\t") {
      flush();
      out.push({ type: "tab" });
      afterTab = true;
    } else if (ch === "\n") {
      flush();
      out.push({ type: "hardBreak" });
    } else {
      buf += ch;
    }
  }
  flush();
  return out;
}

export function paragraph(text: string, opts: { marks?: DocMark[]; attrs?: Partial<ParagraphAttrs> } = {}): DocParagraph {
  const attrs: ParagraphAttrs = { ...opts.attrs, id: opts.attrs?.id || newId() };
  const content = inlineFromText(text, () => opts.marks);
  return content.length ? { type: "paragraph", attrs, content } : { type: "paragraph", attrs };
}

export function emptyDoc(): DocJSON {
  return { type: "doc", content: [paragraph("")] };
}

export const LEAF_TEXT: Readonly<Record<string, string>> = { tab: "\t", hardBreak: "\n" };

export function paragraphText(p: DocParagraph): string {
  let out = "";
  for (const n of p.content ?? []) {
    out += n.type === "text" ? n.text : LEAF_TEXT[n.type] ?? "";
  }
  return out;
}

export function cleanListAttrs(raw: unknown, ordered: boolean): ListAttrs | undefined {
  const a = isObj(raw) ? raw : {};
  const out: ListAttrs = {};
  if (ordered) {
    if (typeof a.type === "string" && (LIST_NUMBER_TYPES as readonly string[]).includes(a.type)) {
      out.type = a.type as ListNumberType;
    }
    if (typeof a.start === "number" && Number.isInteger(a.start) && a.start >= 1) out.start = a.start;
  }
  if (typeof a.indentPt === "number" && Number.isFinite(a.indentPt)) out.indentPt = clampIndentPt(a.indentPt);
  return Object.keys(out).length ? out : undefined;
}

function sameListAttrs(a: ListAttrs | undefined, b: ListAttrs | undefined): boolean {
  return (
    (a?.type ?? null) === (b?.type ?? null) &&
    (a?.start ?? null) === (b?.start ?? null) &&
    (a?.indentPt ?? null) === (b?.indentPt ?? null)
  );
}

const idOfPara = (p: DocParagraph): string => p.attrs?.id ?? "";

const listAttrsOf = (list: DocList): ListAttrs | undefined => cleanListAttrs(list.attrs, list.type === "orderedList");

function seqOf(doc: DocJSON): FlatEntry[] {
  const out: FlatEntry[] = [];
  const walkList = (list: DocList, depth: number) => {
    for (const li of list.content ?? []) {
      let first = true;
      for (const child of li.content ?? []) {
        if (child.type === "paragraph") {
          out.push({ node: child, listType: list.type, listAttrs: listAttrsOf(list), depth, bullet: first });
          first = false;
        } else if (child.type === "bulletList" || child.type === "orderedList") {
          walkList(child, depth + 1);
        }
      }
    }
  };
  for (const b of doc.content ?? []) {
    if (b.type === "paragraph") out.push({ node: b, listType: null, depth: 0, bullet: false });
    else if (b.type === "bulletList" || b.type === "orderedList") walkList(b, 1);
  }
  return out;
}

function newList(listType: DocList["type"], raw: unknown): DocList {
  const list = { type: listType, content: [] } as DocList;
  const cleaned = cleanListAttrs(raw, listType === "orderedList");
  if (cleaned) list.attrs = cleaned;
  return list;
}

function buildSeq(seq: FlatEntry[]): DocJSON {
  type Level = { list: DocList; item?: DocListItem };
  const content: DocBlock[] = [];
  let stack: Level[] = [];
  const newItem = (): DocListItem => ({ type: "listItem", content: [] });

  for (const e of seq) {
    if (e.listType === null) {
      stack = [];
      content.push({ ...e.node });
      continue;
    }
    const d = Math.max(1, e.depth);
    stack.length = Math.min(stack.length, d);
    if (stack.length === d && !sameList(stack[d - 1].list, e)) stack.length = d - 1;
    while (stack.length < d) {
      const level = stack.length + 1;
      const list = newList(e.listType, level === d ? e.listAttrs : undefined);
      if (level === 1) {
        content.push(list);
      } else {
        const parent = stack[level - 2];
        if (!parent.item) {
          parent.item = newItem();
          parent.list.content.push(parent.item);
        }
        parent.item.content.push(list);
      }
      stack.push({ list });
    }
    const top = stack[d - 1];
    if (e.bullet || !top.item) {
      top.item = newItem();
      top.list.content.push(top.item);
    }
    top.item.content.push({ ...e.node });
  }
  return content.length ? { type: "doc", content } : emptyDoc();
}

function sameList(list: DocList, e: FlatEntry): boolean {
  return list.type === e.listType && sameListAttrs(listAttrsOf(list), cleanListAttrs(e.listAttrs, e.listType === "orderedList"));
}

export function flattenDoc(doc: DocJSON): FlatParagraph[] {
  const out: FlatParagraph[] = [];
  for (const e of seqOf(doc)) {
    out.push({
      id: idOfPara(e.node),
      node: e.node,
      text: paragraphText(e.node),
      listType: e.listType,
      ...(e.listAttrs ? { listAttrs: e.listAttrs } : {}),
      depth: e.depth,
      bullet: e.listType ? e.bullet : false,
    });
  }
  return out;
}

export function buildDoc(entries: FlatEntry[]): DocJSON {
  return buildSeq(entries);
}

function plainList(list: DocList, depth: number, out: string[]): void {
  const indent = "  ".repeat(depth - 1);
  const start = list.type === "orderedList" ? (list.attrs?.start ?? 1) : 1;
  list.content.forEach((li, i) => {
    const marker = list.type === "orderedList" ? `${start + i}. ` : "• ";
    let first = true;
    for (const child of li.content ?? []) {
      if (child.type === "paragraph") {
        const text = paragraphText(child).replace(/\t/g, "    ");
        out.push(indent + (first ? marker : " ".repeat(marker.length)) + text);
        first = false;
      } else if (child.type === "bulletList" || child.type === "orderedList") {
        plainList(child, depth + 1, out);
      }
    }
  });
}

export function docPlainText(doc: DocJSON): string {
  const out: string[] = [];
  for (const b of doc.content ?? []) {
    if (b.type === "paragraph") out.push(paragraphText(b).replace(/\t/g, "    "));
    else if (b.type === "bulletList" || b.type === "orderedList") plainList(b, 1, out);
  }
  return out.join("\n");
}

export function findParagraph(doc: DocJSON, id: string): FlatParagraph | null {
  return flattenDoc(doc).find((p) => p.id === id) ?? null;
}

function mapParagraphs(doc: DocJSON, fn: (p: DocParagraph) => DocParagraph): DocJSON {
  const mapList = (list: DocList): DocList =>
    ({
      ...list,
      content: list.content.map((li) => ({
        ...li,
        content: (li.content ?? []).map((c) => (c.type === "paragraph" ? fn(c) : mapList(c))),
      })),
    }) as DocList;
  const mapBlock = (b: DocBlock): DocBlock =>
    b.type === "paragraph" ? fn(b) : b.type === "bulletList" || b.type === "orderedList" ? mapList(b) : b;
  return { ...doc, content: (doc.content ?? []).map(mapBlock) };
}

function withContent(p: DocParagraph, content: DocInline[]): DocParagraph {
  const out: DocParagraph = { ...p };
  delete out.content;
  if (content.length) out.content = content;
  return out;
}

export function setParagraphText(doc: DocJSON, id: string, text: string): DocJSON {
  const found = findParagraph(doc, id);
  if (!found) return doc;
  const old = found.node.content ?? [];
  const firstMarks = old.find(isText)?.marks;
  const tabAt = old.findIndex((n) => n.type === "tab");
  const afterTabMarks = tabAt >= 0 ? old.slice(tabAt + 1).find(isText)?.marks ?? firstMarks : firstMarks;
  const content = inlineFromText(text, (after) => (after ? afterTabMarks : firstMarks));
  return mapParagraphs(doc, (p) => (idOfPara(p) === id ? withContent(p, content) : p));
}

export type TextEdit = { from: number; to: number; text: string };

export function spliceParagraphText(doc: DocJSON, id: string, edits: readonly TextEdit[]): DocJSON | null {
  const found = findParagraph(doc, id);
  if (!found) return null;
  let content: DocInline[] = [...(found.node.content ?? [])];
  for (const edit of [...edits].sort((a, b) => b.from - a.from)) {
    let at = 0;
    let done = false;
    content = content.map((n) => {
      const start = at;
      at += n.type === "text" ? n.text.length : (LEAF_TEXT[n.type] ?? "").length;
      if (done || n.type !== "text" || edit.from < start || edit.to > at) return n;
      done = true;
      return { ...n, text: n.text.slice(0, edit.from - start) + edit.text + n.text.slice(edit.to - start) };
    });
    if (!done) return null;
  }
  const kept = content.filter((n) => n.type !== "text" || n.text !== "");
  return mapParagraphs(doc, (p) => (idOfPara(p) === id ? withContent(p, kept) : p));
}

const countParagraphs = (doc: DocJSON): number => flattenDoc(doc).length;

export function removeParagraphs(doc: DocJSON, ids: Iterable<string>): DocJSON {
  const drop = new Set(ids);
  const seq = seqOf(doc);
  const kept = seq.filter((e) => !drop.has(idOfPara(e.node)));
  if (kept.length === seq.length) return doc;
  const out = buildSeq(kept);
  return countParagraphs(out) ? out : emptyDoc();
}

export function insertParagraphsAfter(doc: DocJSON, afterId: string | null, entries: FlatEntry[]): DocJSON {
  if (!entries.length) return doc;
  const seq = seqOf(doc);
  const used = new Set(seq.map((e) => idOfPara(e.node)));
  const fresh = entries.map((e): FlatEntry => {
    let id = e.node.attrs?.id;
    if (!id || used.has(id)) {
      id = newId();
      while (used.has(id)) id = newId();
    }
    used.add(id);
    return { ...e, node: { ...e.node, attrs: { ...e.node.attrs, id } } };
  });
  let at = 0;
  if (afterId !== null) {
    const idx = seq.findIndex((e) => idOfPara(e.node) === afterId);
    at = idx < 0 ? seq.length : idx + 1;
  }
  return buildSeq([...seq.slice(0, at), ...fresh, ...seq.slice(at)]);
}

export function ensureIds(doc: DocJSON): DocJSON {
  const reserved = new Set(flattenDoc(doc).map((p) => p.id).filter(Boolean));
  const seen = new Set<string>();
  return mapParagraphs(doc, (p) => {
    const id = idOfPara(p);
    if (id && !seen.has(id)) {
      seen.add(id);
      return p;
    }
    let fresh = newId();
    while (reserved.has(fresh) || seen.has(fresh)) fresh = newId();
    seen.add(fresh);
    return { ...p, attrs: { ...p.attrs, id: fresh } };
  });
}

const INLINE_TYPES = new Set(["text", "tab", "hardBreak"]);
const ALIGNS = new Set(["left", "center", "right", "justify"]);
const FONT_SIZE = /^\d+(\.\d+)?pt$/;

/**
 * A link target the document may hold: http(s) or a mailto: address. A bare host ("www.x.com", "linkedin.com/in/x")
 * gets https://. Anything else (javascript:, data:, a scheme-less junk string) is null. Returns the trimmed href.
 */
export function normalizeHref(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > 2048 || /\s/.test(s)) return null;
  if (/^mailto:/i.test(s)) return /^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(s) ? s : null;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      return u.hostname.includes(".") ? s : null;
    } catch {
      return null;
    }
  }
  // Any other scheme (javascript:, data:, ftp:) is refused rather than given https:// in front.
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  return normalizeHref(`https://${s}`);
}

function cleanMark(raw: unknown): DocMark | undefined {
  if (!isObj(raw)) return undefined;
  if (raw.type === "bold") return { type: "bold" };
  if (raw.type === "italic") return { type: "italic" };
  if (raw.type === "underline") return { type: "underline" };
  if (raw.type === "link") {
    const href = normalizeHref(isObj(raw.attrs) ? raw.attrs.href : undefined);
    return href ? { type: "link", attrs: { href } } : undefined;
  }
  if (raw.type !== "textStyle") return undefined;
  const a = isObj(raw.attrs) ? raw.attrs : {};
  const attrs: { fontSize?: string; fontFamily?: string } = {};
  if (typeof a.fontSize === "string" && FONT_SIZE.test(a.fontSize)) {
    const pt = parseFloat(a.fontSize);
    if (pt >= 6 && pt <= 72) attrs.fontSize = a.fontSize;
  }
  if (typeof a.fontFamily === "string" && a.fontFamily && a.fontFamily.length <= 64) attrs.fontFamily = a.fontFamily;
  return Object.keys(attrs).length ? { type: "textStyle", attrs } : undefined;
}

function cleanMarks(raw: unknown): DocMark[] | undefined {
  const out = arr(raw).map(cleanMark).filter((m): m is DocMark => m !== undefined);
  return out.length ? out : undefined;
}

function inlineFrom(nodes: unknown[]): DocInline[] {
  const out: DocInline[] = [];
  for (const n of nodes) {
    if (!isObj(n)) continue;
    if (n.type === "tab") out.push({ type: "tab" });
    else if (n.type === "hardBreak") out.push({ type: "hardBreak" });
    else if (typeof n.text === "string") {
      const marks = cleanMarks(n.marks);
      out.push(...inlineFromText(n.text, () => marks));
    } else out.push(...inlineFrom(arr(n.content)));
  }
  return out;
}

const numIn = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : undefined;

const TAB_ALIGNS = new Set<string>(["left", "center", "right"]);

export function cleanTabStops(raw: unknown): TabStop[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const byPos = new Map<number, TabStop>();
  for (const s of raw) {
    if (!isObj(s) || typeof s.align !== "string" || !TAB_ALIGNS.has(s.align)) continue;
    const pos = numIn(s.pos, Number.MIN_VALUE, TAB_STOP_MAX_PT);
    if (pos === undefined || byPos.has(pos)) continue;
    byPos.set(pos, { pos, align: s.align as TabStopAlign });
  }
  const stops = [...byPos.values()].sort((a, b) => a.pos - b.pos).slice(0, MAX_TAB_STOPS);
  return stops.length ? stops : undefined;
}

export function formatTabStops(stops: TabStop[]): string {
  return stops.map((s) => `${s.pos}:${s.align}`).join(",");
}

export function parseTabStops(attr: string | null | undefined): TabStop[] | null {
  if (!attr) return null;
  const raw = attr.split(",").map((part) => {
    const [pos, align] = part.split(":");
    return { pos: Number(pos), align };
  });
  return cleanTabStops(raw) ?? null;
}

function paragraphFrom(n: Record<string, unknown>): DocParagraph {
  const a = isObj(n.attrs) ? n.attrs : {};
  const attrs: ParagraphAttrs = { id: typeof a.id === "string" && a.id ? a.id : newId() };
  if (typeof a.textAlign === "string" && ALIGNS.has(a.textAlign)) attrs.textAlign = a.textAlign as ParagraphAttrs["textAlign"];
  const sb = numIn(a.spaceBefore, 0, 72);
  if (sb !== undefined) attrs.spaceBefore = sb;
  const sa = numIn(a.spaceAfter, 0, 72);
  if (sa !== undefined) attrs.spaceAfter = sa;
  const lh = numIn(a.lineHeight, 0.8, 3);
  if (lh !== undefined) attrs.lineHeight = lh;
  if (typeof a.borderBottom === "boolean") attrs.borderBottom = a.borderBottom;
  const tabStops = cleanTabStops(a.tabStops);
  if (tabStops) attrs.tabStops = tabStops;
  const content = inlineFrom(arr(n.content));
  return content.length ? { type: "paragraph", attrs, content } : { type: "paragraph", attrs };
}

function paragraphFromInline(content: DocInline[]): DocParagraph {
  return content.length ? { type: "paragraph", attrs: { id: newId() }, content } : { type: "paragraph", attrs: { id: newId() } };
}

function listItemFrom(li: Record<string, unknown>): DocListItem {
  const kids = li.type === "listItem" ? arr(li.content) : [li];
  let blocks = blocksFrom(kids);
  if (!blocks.length || blocks[0].type !== "paragraph") blocks = [paragraphFromInline([]), ...blocks];
  return { type: "listItem", content: blocks };
}

function listFrom(n: Record<string, unknown>): DocBlock[] {
  const items = arr(n.content).filter(isObj).map(listItemFrom);
  if (!items.length) return [];
  const ordered = n.type === "orderedList";
  return [{ ...newList(ordered ? "orderedList" : "bulletList", n.attrs), content: items } as DocList];
}

function blockFrom(n: unknown): DocBlock[] {
  if (!isObj(n)) return [];
  if (n.type === "paragraph") return [paragraphFrom(n)];
  if (n.type === "bulletList" || n.type === "orderedList") return listFrom(n);
  // A stored horizontal line (older documents) is an empty paragraph with a bottom border.
  if (n.type === "horizontalRule") return [{ type: "paragraph", attrs: { id: newId(), borderBottom: true } }];
  if (Array.isArray(n.content)) return blocksFrom(n.content);
  return typeof n.text === "string" ? [paragraphFromInline(inlineFrom([n]))] : [];
}

function blocksFrom(nodes: unknown[]): DocBlock[] {
  const out: DocBlock[] = [];
  let run: unknown[] = [];
  const flush = () => {
    if (run.length) out.push(paragraphFromInline(inlineFrom(run)));
    run = [];
  };
  for (const n of nodes) {
    if (isObj(n) && typeof n.type === "string" && INLINE_TYPES.has(n.type)) {
      run.push(n);
      continue;
    }
    flush();
    out.push(...blockFrom(n));
  }
  flush();
  return out;
}

export function normalizeDoc(raw: unknown): DocJSON {
  const content = isObj(raw) ? blocksFrom(arr(raw.content)) : [];
  if (!content.length) return emptyDoc();
  if (!flattenDoc({ type: "doc", content }).length) content.push(paragraphFromInline([]));
  return ensureIds({ type: "doc", content });
}

function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => canon(x));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x === null || x === undefined) continue;
      if ((k === "content" || k === "marks" || k === "tabStops") && Array.isArray(x) && x.length === 0) continue;
      const c = canon(x);
      // Attrs with only null or unset values are no attrs (TipTap writes an attrs object on every list node).
      if (k === "attrs" && isObj(c) && Object.keys(c).length === 0) continue;
      out[k] = c;
    }
    return out;
  }
  return v;
}

export function docEquals(a: DocJSON, b: DocJSON): boolean {
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}
