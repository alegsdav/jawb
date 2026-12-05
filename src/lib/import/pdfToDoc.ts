/**
 * Reads a PDF into a resume document (version 4) without changing how it looks. No AI: the text runs keep their
 * font, size, bold and italic; the lines and columns come from where the text sits; the rules drawn under lines
 * become paragraph borders; the page margins come from the blank space around the text.
 *
 * It reads text PDFs (Word, Google Docs, LaTeX, this app's export). A scan has no text and is refused.
 * Best effort: anything odd (text boxes, columns, rotated text) comes out as plain paragraphs in reading order.
 */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { buildDoc, newId, normalizeDoc, type FlatEntry } from "@/lib/doc/model";
import { clampIndentPt } from "@/lib/doc/types";
import { glyphWidthsUnits, hasMeasuredWidths } from "@/lib/pdfTextWidths";
import type {
  DocInline,
  DocJSON,
  DocList,
  DocMark,
  DocParagraph,
  PageSetup,
  ParagraphAttrs,
  TabStop,
  TabStopAlign,
} from "@/lib/doc/types";

export const NO_TEXT_MESSAGE =
  "This PDF has no selectable text (it may be a scan). Export it again as a text PDF, or paste the text.";

export class NoTextError extends Error {
  constructor(message = NO_TEXT_MESSAGE) {
    super(message);
    this.name = "NoTextError";
  }
}

const LINE_TOLERANCE = 0.3;
const SPACE_GAP = 0.15;
const TAB_GAP = 3;
const RIGHT_PART_GAP = 1.5;
const COLUMN_GAP = 1.5;
const SPACE_EM = 0.28;
const MARGIN_TOLERANCE = 0.05;
const WRAP_PITCH = 1.6;
const TIGHT_PITCH = 1.25;
const WRAP_FILL = 0.85;
const MAX_SPACE_BEFORE = 24;
const DEFAULT_LINE_RATIO = 1.15; // the editor's own line height: no lineHeight is written for a paragraph at this ratio
const LINE_RATIO_SLACK = 0.01;
const BASELINE_ASCENT = 0.92;
const MIN_LINE_RATIO = 1.0;
const MAX_LINE_RATIO = 1.6;
const MIN_WRAPPED_GAPS = 3;
const PACKED_MIN = 1.0;
const PACKED_MAX = 1.45;
const OWN_RATIO_DIFF = 0.08;
const BULLET_TEXT_TOLERANCE = 0.6;
const RULE_MIN_WIDTH = 0.5;
const RULE_MAX_HEIGHT = 2.5;
const UNDERLINE_MAX_DROP = 0.25;
const UNDERLINE_SLACK = 0.5;
const PT_PER_INCH = 72;
const FOOTER_ZONE = 0.12;
const HEADER_ZONE = 0.08;
const FOOTER_GAP = 2.5;
const FOOTER_SHORT = 0.6;

const BULLET_RE = /^\s*[•●▪◦‣⁃·\-–*o§]\s+/;
const GENERATED_NAME = /^g_d\d+_f\d+$/;
const SUBSET_PREFIX = /^[A-Z]{6}\+/;
const STYLE_SUFFIX = /(Bold|Italic|Oblique|Regular|Semibold|Black|Heavy|Medium|Light|Demi)+$/;
const BOLD_NAME = /bold|black|heavy|semibold|demi/i;
const ITALIC_NAME = /italic|oblique/i;
const TEX_BOLD_NAME = /^CMBX/;
const TEX_ITALIC_NAME = /^(CMTI|CMSL|LMRomanSlant)/;
const TEX_ROMAN_NAME = /^(LMRoman|CMR|CMBX|CMTI|CMSL|SFRM)/;
const TEX_SANS_NAME = /^(LMSans|CMSS)/;

export type FontInfo = { family?: string; bold: boolean; italic: boolean };

const FAMILY_ALIASES: Record<string, string> = {
  times: "Times New Roman",
  "times roman": "Times New Roman",
  "deja vu serif": "DejaVu Serif",
  "deja vu sans": "DejaVu Sans",
};

export function fontInfo(rawName: string, flags: { bold?: boolean; italic?: boolean } = {}): FontInfo {
  const name = rawName.replace(SUBSET_PREFIX, "");
  const base = name.split(/[-,]/)[0].replace(/(PSMT|MT|PS)$/, "").replace(STYLE_SUFFIX, "");
  const spaced = base.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  const family = texFamily(base) ?? FAMILY_ALIASES[spaced.toLowerCase()] ?? spaced;
  return {
    family: family && !GENERATED_NAME.test(name) ? family : undefined,
    bold: !!flags.bold || BOLD_NAME.test(name) || TEX_BOLD_NAME.test(base),
    italic: !!flags.italic || ITALIC_NAME.test(name) || TEX_ITALIC_NAME.test(base),
  };
}

function texFamily(base: string): string | undefined {
  if (TEX_ROMAN_NAME.test(base)) return "Latin Modern Roman";
  if (TEX_SANS_NAME.test(base)) return "Latin Modern Sans";
  return undefined;
}

type Style = FontInfo & { size: number };

type Piece = { text: string; style: Style; x: number; w: number; href?: string; underline?: boolean };

type TextItem = { str: string; x: number; y: number; w: number; style: Style; ws: boolean };

type ColumnStop = { x: number; align: TabStopAlign };

type Line = { y: number; size: number; x0: number; x1: number; pieces: Piece[]; stops?: ColumnStop[] };

type LinkBox = { href: string; x0: number; x1: number; top: number; bottom: number };

type Rule = { y: number; x0: number; x1: number };

type PageText = { width: number; height: number; lines: Line[]; rules: Rule[] };

type Para = { bullet: boolean; lines: Line[]; pieces: Piece[]; textX: number; depth: number };

type Item = { y: number; entry: FlatEntry; indent?: number };

export async function pdfToDoc(data: Uint8Array): Promise<{ doc: DocJSON; page: PageSetup }> {
  const task = pdfjs.getDocument({
    data,
    useWorkerFetch: false,
    disableFontFace: true,
    // Without this pdf.js 6 leaves only the loaded name on an embedded font: no bold, italic or family.
    fontExtraProperties: true,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  try {
    const pdf = await task.promise;
    const raw: PageText[] = [];
    for (let i = 1; i <= pdf.numPages; i++) raw.push(await readPage(await pdf.getPage(i)));
    if (!raw.some((p) => p.lines.length)) throw new NoTextError();
    const pages = withoutFurniture(raw);
    const laid = pages.map(layOut);
    const ratio = documentLineRatio(laid);
    const items = laid.flatMap((l) => pageItems(l, ratio));
    return { doc: docFromItems(items), page: pageSetupOf(pages) };
  } finally {
    await task.destroy();
  }
}

async function readPage(page: PDFPageProxy): Promise<PageText> {
  const ops = await page.getOperatorList();
  const content = await page.getTextContent();
  const { width, height } = page.getViewport({ scale: 1 });
  const fonts = new Map<string, FontInfo>();
  const items: TextItem[] = [];
  for (const it of content.items) {
    if (!("str" in it) || !it.str) continue;
    const [, , c, d, x, y] = it.transform;
    const size = Math.hypot(c, d);
    if (!size) continue;
    if (!fonts.has(it.fontName)) fonts.set(it.fontName, fontOf(page, it.fontName));
    items.push({
      str: it.str,
      x,
      y: height - y,
      w: it.width,
      style: { ...fonts.get(it.fontName)!, size },
      ws: !it.str.trim(),
    });
  }
  const rules = rulesSafely(ops).map((r) => ({ ...r, y: height - r.y }));
  const links = linksOf((await page.getAnnotations()) as LinkAnnotation[], height);
  return { width, height, lines: linkLines(linesOf(items), links), rules };
}

type LinkAnnotation = { subtype?: string; url?: string; unsafeUrl?: string; rect?: number[] };

const WEB_RE = /^https?:\/\/\S+$/i;
const MAIL_RE = /^mailto:\S+$/i;
const DOMAIN_RE = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#]\S*)?$/i;

export function hrefOf(raw: string | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  if (WEB_RE.test(s) || MAIL_RE.test(s)) return s;
  if (DOMAIN_RE.test(s)) return `https://${s}`;
  return null;
}

function linksOf(annots: LinkAnnotation[], height: number): LinkBox[] {
  const out: LinkBox[] = [];
  for (const a of annots) {
    if (a.subtype !== "Link" || !a.rect) continue;
    const href = hrefOf(a.url ?? a.unsafeUrl);
    if (!href) continue;
    const [x1, y1, x2, y2] = a.rect;
    out.push({
      href,
      x0: Math.min(x1, x2),
      x1: Math.max(x1, x2),
      top: height - Math.max(y1, y2),
      bottom: height - Math.min(y1, y2),
    });
  }
  return out;
}

function onLine(l: LinkBox, line: Line): boolean {
  const slack = 0.1 * line.size;
  return line.y >= l.top - slack && line.y <= l.bottom + slack;
}

function shownForms(href: string): string[] {
  const bare = href.replace(/^https?:\/\//i, "").replace(/^mailto:/i, "").replace(/\/$/, "");
  return [...new Set([bare, href])];
}

function occurrences(text: string, needle: string): [number, number][] {
  const out: [number, number][] = [];
  for (let at = text.indexOf(needle); at >= 0 && needle; at = text.indexOf(needle, at + 1)) out.push([at, at + needle.length]);
  return out;
}

function charEdges(p: Piece): number[] {
  const n = p.text.length;
  const weights = hasMeasuredWidths(p.style.family)
    ? glyphWidthsUnits(p.text, p.style.family ?? null, p.style.bold, p.style.italic)
    : Array.from({ length: n }, () => 1);
  const total = weights.reduce((sum, w) => sum + w, 0);
  const scale = total ? p.w / total : 0;
  const edges = [p.x];
  for (const w of weights) edges.push(edges[edges.length - 1] + w * scale);
  return edges;
}

function hrefsOf(p: Piece, line: Line, links: LinkBox[]): (string | undefined)[] {
  const n = p.text.length;
  const out: (string | undefined)[] = Array.from({ length: n }, () => undefined);
  const edges = charEdges(p);
  const center = (s: number, e: number) => (edges[s] + edges[e]) / 2;
  for (const l of links) {
    if (!onLine(l, line)) continue;
    const found = shownForms(l.href)
      .flatMap((f) => occurrences(p.text, f))
      .find(([s, e]) => p.w > 0 && center(s, e) >= l.x0 && center(s, e) <= l.x1);
    if (found) {
      for (let i = found[0]; i < found[1]; i++) out[i] ??= l.href;
      continue;
    }
    for (let i = 0; i < n; i++) {
      const x = center(i, i + 1);
      const inBox = p.w === 0 ? x > l.x0 + 0.5 && x < l.x1 - 0.5 : x >= l.x0 && x <= l.x1;
      if (inBox) out[i] ??= l.href;
    }
  }
  return out;
}

const SEPARATOR_RE = /^[|·•●▪◦‣⁃,;:/\\–—-]$/;

function trimLinkEdges(text: string, hrefs: (string | undefined)[]): void {
  const trimmable = (i: number) => {
    const ch = text[i];
    if (/\s/.test(ch)) return true;
    const standalone = (i === 0 || /\s/.test(text[i - 1])) && (i === text.length - 1 || /\s/.test(text[i + 1]));
    return SEPARATOR_RE.test(ch) && standalone;
  };
  for (let s = 0; s < hrefs.length; ) {
    if (!hrefs[s]) {
      s++;
      continue;
    }
    let e = s;
    while (e < hrefs.length && hrefs[e] === hrefs[s]) e++;
    let a = s;
    let b = e;
    while (a < b && trimmable(a)) a++;
    while (b > a && trimmable(b - 1)) b--;
    for (let i = s; i < e; i++) if (i < a || i >= b) hrefs[i] = undefined;
    s = e;
  }
}

function splitByHref(pieces: Piece[], hrefs: (string | undefined)[]): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const p of pieces) {
    const n = p.text.length;
    const own = hrefs.slice(at, at + n);
    at += n;
    if (p.text === "\t" || own.every((h) => h === own[0])) {
      out.push(own[0] ? { ...p, href: own[0] } : p);
      continue;
    }
    const edges = charEdges(p);
    let start = 0;
    for (let i = 1; i <= n; i++) {
      if (i < n && own[i] === own[start]) continue;
      const piece: Piece = {
        text: p.text.slice(start, i),
        style: p.style,
        x: edges[start],
        w: edges[i] - edges[start],
      };
      if (own[start]) piece.href = own[start];
      out.push(piece);
      start = i;
    }
  }
  return out;
}

function linkLines(lines: Line[], links: LinkBox[]): Line[] {
  if (!links.length) return lines;
  return lines.map((line) => {
    const hrefs = line.pieces.flatMap((p) => (p.text === "\t" ? [undefined] : hrefsOf(p, line, links)));
    trimLinkEdges(lineText(line), hrefs);
    return { ...line, pieces: splitByHref(line.pieces, hrefs) };
  });
}

/**
 * The text a rule underlines is marked underline: a rule just under a line's baseline, spanning some of its characters.
 * Linked text is skipped, as viewers draw links underlined and the link already shows that. Rules here are the short
 * ones only: a full-width rule is a paragraph border or a rule block, never an underline.
 */
function underlineLines(lines: Line[], rules: Rule[]): Line[] {
  if (!rules.length) return lines;
  return lines.map((line) => {
    const under = rules.filter((r) => {
      const drop = r.y - line.y;
      return drop > 0 && drop <= UNDERLINE_MAX_DROP * line.size;
    });
    if (!under.length) return line;
    return { ...line, pieces: line.pieces.flatMap((p) => underlinedPieces(p, under)) };
  });
}

function underlinedPieces(p: Piece, rules: Rule[]): Piece[] {
  if (p.text === "\t" || p.href) return [p];
  const n = p.text.length;
  const edges = charEdges(p);
  const flags = Array.from({ length: n }, (_, i) => {
    const x = (edges[i] + edges[i + 1]) / 2;
    return rules.some((r) => x >= r.x0 - UNDERLINE_SLACK && x <= r.x1 + UNDERLINE_SLACK);
  });
  trimEdgeSpaces(p.text, flags);
  if (!flags.some(Boolean)) return [p];
  const out: Piece[] = [];
  let start = 0;
  for (let i = 1; i <= n; i++) {
    if (i < n && flags[i] === flags[start]) continue;
    out.push({
      text: p.text.slice(start, i),
      style: p.style,
      x: edges[start],
      w: edges[i] - edges[start],
      ...(p.href ? { href: p.href } : {}),
      ...(flags[start] ? { underline: true } : {}),
    });
    start = i;
  }
  return out;
}

function trimEdgeSpaces(text: string, flags: boolean[]): void {
  for (let s = 0; s < flags.length; ) {
    if (!flags[s]) {
      s++;
      continue;
    }
    let e = s;
    while (e < flags.length && flags[e]) e++;
    let a = s;
    let b = e;
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    for (let i = s; i < e; i++) if (i < a || i >= b) flags[i] = false;
    s = e;
  }
}

function fontOf(page: PDFPageProxy, name: string): FontInfo {
  if (!page.commonObjs.has(name)) return { bold: false, italic: false };
  const f = page.commonObjs.get(name) as { name?: string; loadedName?: string; bold?: boolean; italic?: boolean };
  return fontInfo(f.name || f.loadedName || "", { bold: f.bold, italic: f.italic });
}

function linesOf(items: TextItem[]): Line[] {
  const groups: TextItem[][] = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(it.y - g[0].y) <= LINE_TOLERANCE * it.style.size) g.push(it);
    else groups.push([it]);
  }
  return groups
    .filter((g) => g.some((it) => !it.ws))
    .map((g) => lineOf(g.sort((a, b) => a.x - b.x)));
}

function lineOf(items: TextItem[]): Line {
  const real = items.filter((it) => !it.ws);
  const size = Math.max(...real.map((it) => it.style.size));
  const pieces: Piece[] = [];
  let prev: TextItem | undefined;
  let spaced = false;
  let tabbed = false;
  for (const it of items) {
    if (it.ws) {
      spaced = true;
      continue;
    }
    if (prev) {
      const last = pieces[pieces.length - 1];
      const gap = it.x - (prev.x + prev.w);
      const gapStart = prev.x + prev.w;
      if (gap > TAB_GAP * size && !tabbed) {
        pieces.push({ text: "\t", style: last.style, x: gapStart, w: 0 });
        tabbed = true;
      } else if ((gap > SPACE_GAP * size || spaced) && !/\s$/.test(last.text) && !/^\s/.test(it.str)) {
        pieces.push({ text: " ", style: last.style, x: gapStart, w: 0 });
      }
    }
    pieces.push({ text: it.str, style: it.style, x: it.x, w: it.w });
    prev = it;
    spaced = false;
  }
  return {
    y: real[0].y,
    size,
    x0: Math.min(...real.map((it) => it.x)),
    x1: Math.max(...real.map((it) => it.x + it.w)),
    pieces,
  };
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function mul(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

const PATH_ARGS: Record<number, number> = { 0: 2, 1: 2, 2: 6, 3: 4, 4: 0 };

function pathPoints(data: ArrayLike<number> | null | undefined, ctm: Matrix): [number, number][] {
  const pts: [number, number][] = [];
  if (!data) return pts;
  for (let i = 0; i < data.length; ) {
    const n = PATH_ARGS[data[i++]] ?? 0;
    for (let k = 0; k < n; k += 2) {
      const x = data[i + k];
      const y = data[i + k + 1];
      pts.push([x * ctm[0] + y * ctm[2] + ctm[4], x * ctm[1] + y * ctm[3] + ctm[5]]);
    }
    i += n;
  }
  return pts;
}

function rulesOf(ops: { fnArray: number[]; argsArray: unknown[] }): Rule[] {
  const { OPS } = pdfjs;
  const strokes = new Set<number>([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke]);
  const fills = new Set<number>([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke]);
  const rules: Rule[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = IDENTITY;
  let lineWidth = 1;
  ops.fnArray.forEach((op, i) => {
    const args = ops.argsArray[i] as unknown[] | null;
    if (op === OPS.save) stack.push(ctm);
    else if (op === OPS.restore) ctm = stack.pop() ?? IDENTITY;
    else if (op === OPS.transform) ctm = mul(args as Matrix, ctm);
    else if (op === OPS.setLineWidth) lineWidth = (args as number[])[0];
    else if (op === OPS.constructPath) {
      const [paint, data] = args as [number, [ArrayLike<number> | null] | null];
      const rule = ruleOf(pathPoints(data?.[0], ctm), {
        stroke: strokes.has(paint) && lineWidth <= 3,
        fill: fills.has(paint),
      });
      if (rule) rules.push(rule);
    }
  });
  return rules;
}

/**
 * The rules of a page, or none when they cannot be read. A rule is decoration: a drawing this reader does not
 * understand must not make the whole import fail, so the page's text still comes out, without borders.
 */
export function rulesSafely(ops: { fnArray: number[]; argsArray: unknown[] }): Rule[] {
  try {
    return rulesOf(ops);
  } catch {
    return [];
  }
}

function ruleOf(pts: [number, number][], paint: { stroke: boolean; fill: boolean }): Rule | null {
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const height = Math.max(...ys) - Math.min(...ys);
  const flat = paint.stroke && height <= 0.5;
  const thin = paint.fill && height <= RULE_MAX_HEIGHT;
  if (!flat && !thin) return null;
  return { y: (Math.max(...ys) + Math.min(...ys)) / 2, x0: Math.min(...xs), x1: Math.max(...xs) };
}

function hasTab(line: Line): boolean {
  return line.pieces.some((p) => p.text === "\t");
}

function lineText(line: Line): string {
  return line.pieces.map((p) => p.text).join("");
}

function xAtChar(pieces: Piece[], n: number): number {
  let pos = 0;
  for (const p of pieces) {
    if (n < pos + p.text.length) return p.x + ((n - pos) / p.text.length) * p.w;
    pos += p.text.length;
  }
  const last = pieces[pieces.length - 1];
  return last.x + last.w;
}

function dropChars(pieces: Piece[], n: number): Piece[] {
  let left = n;
  const out: Piece[] = [];
  for (const p of pieces) {
    if (left >= p.text.length) {
      left -= p.text.length;
      continue;
    }
    out.push(left > 0 ? { ...p, text: p.text.slice(left) } : p);
    left = 0;
  }
  return out;
}

function startParagraph(line: Line): Para {
  const m = BULLET_RE.exec(lineText(line));
  if (!m) return { bullet: false, lines: [line], pieces: line.pieces, textX: line.x0, depth: 0 };
  return {
    bullet: true,
    lines: [line],
    pieces: dropChars(line.pieces, m[0].length),
    textX: xAtChar(line.pieces, m[0].length),
    depth: 0,
  };
}

function continues(para: Para, line: Line, right: number, width: number): boolean {
  const last = para.lines[para.lines.length - 1];
  const pitch = line.y - last.y;
  if (!(pitch > 0 && pitch <= WRAP_PITCH * line.size) || Math.abs(line.size - last.size) > 0.5) return false;
  if (hasTab(last) || hasTab(line)) return false;
  if (para.bullet) return Math.abs(line.x0 - para.textX) <= BULLET_TEXT_TOLERANCE * line.size;
  if (Math.abs(line.x0 - para.lines[0].x0) > 2) return false;
  if (startsLabelled(line) && startsLabelled(para.lines[0])) return false;
  if (line.pieces[0]?.style.bold && !last.pieces[last.pieces.length - 1]?.style.bold) return false;
  if (last.x1 >= right - 0.05 * width) return true;
  return pitch <= TIGHT_PITCH * line.size && !startsNewItem(last, line) && (wouldWrap(last, line, right) || isFull(last, right, width));
}

const LABEL_RE = /^[^\s:][^:]{0,32}:\s/;

function startsLabelled(line: Line): boolean {
  return LABEL_RE.test(lineText(line).trim());
}

function startsNewItem(last: Line, line: Line): boolean {
  return /[.!?:]["'”’)\]]?$/.test(lineText(last).trim()) && /^[A-Z]/.test(lineText(line).trim());
}

function isFull(last: Line, right: number, width: number): boolean {
  return (last.x1 - (right - width)) / width >= WRAP_FILL;
}

function wouldWrap(last: Line, line: Line, right: number): boolean {
  return last.x1 + SPACE_EM * line.size + firstWordWidth(line) > right;
}

function firstWordWidth(line: Line): number {
  let w = 0;
  for (const p of line.pieces) {
    if (p.text === "\t") break;
    const at = p.text.search(/\s/);
    if (at >= 0) return w + (p.w * at) / p.text.length;
    w += p.w;
  }
  return w;
}

type ColumnGap = { from: number; to: number };

function columnGaps(pieces: Piece[], size: number): ColumnGap[] {
  const gaps: ColumnGap[] = [];
  let prev = -1;
  pieces.forEach((p, i) => {
    if (p.text === " " || p.text === "\t") return;
    if (prev >= 0 && p.x - (pieces[prev].x + pieces[prev].w) > COLUMN_GAP * size) gaps.push({ from: prev + 1, to: i });
    prev = i;
  });
  return gaps;
}

function resolveTabs(line: Line, right: number, width: number): Line {
  const endsAtMargin = Math.abs(line.x1 - right) <= MARGIN_TOLERANCE * width;
  const gaps = columnGaps(line.pieces, line.size);
  if (gaps.length > 1 || (gaps.length === 1 && !endsAtMargin)) return columnLine(line, gaps, endsAtMargin);
  if (gaps.length === 1 && endsAtMargin) return rightPartLine(line, right);
  return line;
}

function rightPartLine(line: Line, right: number): Line {
  const pieces = line.pieces;
  if (pieces.some((p) => p.text === "\t")) return line;
  for (let i = pieces.length - 2; i > 0; i--) {
    const p = pieces[i];
    if (p.text === " ") {
      const next = pieces[i + 1];
      if (next.x - p.x > RIGHT_PART_GAP * line.size && next.x - line.x0 > 0.5 * (right - line.x0)) {
        return { ...line, pieces: pieces.map((q, j) => (j === i ? { ...q, text: "\t" } : q)) };
      }
    }
  }
  return line;
}

function columnLine(line: Line, gaps: ColumnGap[], endsAtMargin: boolean): Line {
  const pieces: Piece[] = [];
  const stops: ColumnStop[] = [];
  let from = 0;
  gaps.forEach((g, k) => {
    pieces.push(...line.pieces.slice(from, g.from));
    const before = line.pieces[g.from - 1];
    pieces.push({ text: "\t", style: before.style, x: before.x + before.w, w: 0 });
    from = g.to;
    const last = k === gaps.length - 1;
    stops.push(last && endsAtMargin ? { x: line.x1, align: "right" } : { x: line.pieces[g.to].x, align: "left" });
  });
  pieces.push(...line.pieces.slice(from));
  return { ...line, pieces, stops };
}

function paragraphsOf(lines: Line[], right: number, width: number): Para[] {
  const out: Para[] = [];
  for (const line of lines) {
    const cur = out[out.length - 1];
    if (BULLET_RE.test(lineText(line)) || !cur || !continues(cur, line, right, width)) {
      out.push(startParagraph(line));
      continue;
    }
    cur.lines.push(line);
    if (cur.bullet && cur.lines.length === 2) cur.textX = line.x0;
    cur.pieces = [...cur.pieces, { text: " ", style: cur.pieces[cur.pieces.length - 1].style, x: line.x0, w: 0 }, ...line.pieces];
  }
  return out;
}

function assignDepths(paras: Para[]): void {
  const edges: number[] = [];
  for (const p of paras.filter((q) => q.bullet)) {
    const x = p.lines[0].x0;
    if (!edges.some((e) => Math.abs(e - x) <= 4)) edges.push(x);
  }
  edges.sort((a, b) => a - b);
  for (const p of paras.filter((q) => q.bullet)) {
    const x = p.lines[0].x0;
    p.depth = edges.findIndex((e) => Math.abs(e - x) <= 4) + 1;
  }
}

/**
 * The right edge of the content. Resumes use symmetric margins, so the right edge is at least the mirror of the left
 * one: a page whose widest line is short (a centered name, short lines) must not read as a right-aligned page.
 */
function contentRight(lines: Line[], left: number, width: number): number {
  return Math.max(Math.max(...lines.map((l) => l.x1)), width - left);
}

function alignOf(line: Line, left: number, right: number): ParagraphAttrs["textAlign"] {
  const width = right - left;
  const center = (left + right) / 2;
  if (line.x0 > left + 1 && Math.abs((line.x0 + line.x1) / 2 - center) < 0.02 * width) return "center";
  if (Math.abs(line.x1 - right) < 2 && line.x0 > center) return "right";
  return undefined;
}

function gapBelow(prev: Para, para: Para, prevRatio: number): number {
  const last = prev.lines[prev.lines.length - 1];
  const first = para.lines[0];
  return first.y - last.y - (prevRatio - BASELINE_ASCENT) * last.size - BASELINE_ASCENT * first.size;
}

function spaceBeforeOf(prev: Para, para: Para, prevRatio: number): number | undefined {
  const extra = gapBelow(prev, para, prevRatio);
  return extra >= 2 ? Math.min(MAX_SPACE_BEFORE, Math.round(extra * 2) / 2) : undefined;
}

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

function clampRatio(r: number): number {
  return round3(Math.min(MAX_LINE_RATIO, Math.max(MIN_LINE_RATIO, r)));
}

function lineHeightOf(ratio: number): number | undefined {
  return Math.abs(ratio - DEFAULT_LINE_RATIO) < LINE_RATIO_SLACK ? undefined : ratio;
}

function wrappedRatios(para: Para): number[] {
  return para.lines.slice(1).map((l, i) => (l.y - para.lines[i].y) / Math.max(l.size, para.lines[i].size));
}

function documentLineRatio(pages: Laid[]): number {
  const wrapped = pages.flatMap((p) => p.paras.flatMap(wrappedRatios));
  if (wrapped.length >= MIN_WRAPPED_GAPS) return clampRatio(median(wrapped));
  const packed: number[] = [];
  for (const { paras } of pages) {
    for (let i = 1; i < paras.length; i++) {
      const [prev, cur] = [paras[i - 1], paras[i]];
      if (prev.lines.length !== 1 || cur.lines.length !== 1) continue;
      const [a, b] = [prev.lines[0], cur.lines[0]];
      if (Math.abs(a.size - b.size) > 0.5) continue;
      const r = (b.y - a.y) / a.size;
      if (r >= PACKED_MIN && r <= PACKED_MAX) packed.push(r);
    }
  }
  if (packed.length) return clampRatio(median(packed));
  if (wrapped.length) return clampRatio(median(wrapped));
  return DEFAULT_LINE_RATIO;
}

function paraRatio(para: Para, documentRatio: number): number {
  const gaps = wrappedRatios(para);
  if (!gaps.length) return documentRatio;
  const own = clampRatio(median(gaps));
  return Math.abs(own - documentRatio) > OWN_RATIO_DIFF ? own : documentRatio;
}

function writtenRatio(paras: Para[], i: number, documentRatio: number): number {
  const para = paras[i];
  const next = paras[i + 1];
  if (para.lines.length > 1 || !next) return paraRatio(para, documentRatio);
  if (Math.abs(para.lines[0].size - next.lines[0].size) <= 0.5) return paraRatio(para, documentRatio);
  const fits = (ratio: number) => gapBelow(para, next, ratio) >= 2;
  return !fits(documentRatio) && fits(DEFAULT_LINE_RATIO) ? DEFAULT_LINE_RATIO : documentRatio;
}

type Laid = { page: PageText; left: number; right: number; width: number; paras: Para[] };

function layOut(page: PageText): Laid {
  const left = Math.min(...page.lines.map((l) => l.x0));
  const right = contentRight(page.lines, left, page.width);
  const width = right - left;
  const shortRules = page.rules.filter((r) => r.x1 - r.x0 < RULE_MIN_WIDTH * width);
  const lines = underlineLines(page.lines.map((l) => resolveTabs(l, right, width)), shortRules);
  const paras = paragraphsOf(lines, right, width);
  assignDepths(paras);
  return { page, left, right, width, paras };
}

function pageItems({ page, left, right, width, paras }: Laid, ratio: number): Item[] {
  const textStarts = bulletTextStarts(paras);
  const borders = new Set<Para>();
  const lineItems: Item[] = [];
  for (const rule of page.rules) {
    if (rule.x1 - rule.x0 < RULE_MIN_WIDTH * width) continue;
    const above = paras.filter((p) => p.lines[p.lines.length - 1].y < rule.y);
    const near = above[above.length - 1];
    const gap = near ? rule.y - near.lines[near.lines.length - 1].y : Infinity;
    if (near && gap <= 1.5 * near.lines[near.lines.length - 1].size) borders.add(near);
    else lineItems.push({ y: rule.y, entry: lineEntry(ratio) });
  }
  const items: Item[] = paras.flatMap((para, i) => {
    const origin = para.bullet ? textStarts.get(para)! : left;
    const node = nodeOf(para, {
      align: para.bullet ? undefined : alignOf(para.lines[0], left, right),
      spaceBefore: i > 0 ? spaceBeforeOf(paras[i - 1], para, writtenRatio(paras, i - 1, ratio)) : undefined,
      lineHeight: lineHeightOf(writtenRatio(paras, i, ratio)),
      border: borders.has(para),
      tabStops: tabStopsOf(para, origin),
    });
    if (!node) return [];
    const entry: FlatEntry = para.bullet
      ? { node, listType: "bulletList", depth: para.depth, bullet: true }
      : { node, listType: null, depth: 0, bullet: false };
    return [{ y: para.lines[0].y, entry, indent: para.bullet ? textStarts.get(para)! - left : undefined }];
  });
  return [...items, ...lineItems].sort((a, b) => a.y - b.y);
}

function bulletTextStarts(paras: Para[]): Map<Para, number> {
  const exact = new Map<number, number[]>();
  for (const p of paras) {
    if (p.bullet && p.lines.length > 1) exact.set(p.depth, [...(exact.get(p.depth) ?? []), p.textX]);
  }
  const out = new Map<Para, number>();
  for (const p of paras) {
    const known = exact.get(p.depth);
    out.set(p, p.bullet && p.lines.length === 1 && known ? median(known) : p.textX);
  }
  return out;
}

function nodeOf(
  para: Para,
  opts: {
    align: ParagraphAttrs["textAlign"];
    spaceBefore: number | undefined;
    lineHeight: number | undefined;
    border: boolean;
    tabStops: TabStop[] | undefined;
  },
): DocParagraph | null {
  const content = inlineOf(para.pieces);
  if (!content.length) return null;
  const attrs: ParagraphAttrs = { id: newId() };
  if (opts.align) attrs.textAlign = opts.align;
  if (opts.spaceBefore) attrs.spaceBefore = opts.spaceBefore;
  if (opts.lineHeight !== undefined) attrs.lineHeight = opts.lineHeight;
  if (opts.border) attrs.borderBottom = true;
  if (opts.tabStops) attrs.tabStops = opts.tabStops;
  return { type: "paragraph", attrs, content };
}

function tabStopsOf(para: Para, origin: number): TabStop[] | undefined {
  const stops = para.lines
    .flatMap((l) => l.stops ?? [])
    .map((s): TabStop => ({ pos: Math.round((s.x - origin) * 100) / 100, align: s.align }))
    .filter((s) => s.pos > 0);
  return stops.length ? stops : undefined;
}

function marksOf(s: Style, href?: string, underline?: boolean): DocMark[] {
  const marks: DocMark[] = [];
  if (s.bold) marks.push({ type: "bold" });
  if (s.italic) marks.push({ type: "italic" });
  if (underline) marks.push({ type: "underline" });
  const attrs: { fontSize: string; fontFamily?: string } = { fontSize: `${Math.round(s.size * 2) / 2}pt` };
  if (s.family) attrs.fontFamily = s.family;
  marks.push({ type: "textStyle", attrs });
  if (href) marks.push({ type: "link", attrs: { href } });
  return marks;
}

function inlineOf(pieces: Piece[]): DocInline[] {
  const out: DocInline[] = [];
  let prevKey = "";
  for (const p of pieces) {
    if (p.text === "\t") {
      out.push({ type: "tab" });
      prevKey = "";
      continue;
    }
    const marks = marksOf(p.style, p.href, p.underline);
    const key = JSON.stringify(marks);
    const last = out[out.length - 1];
    if (last?.type === "text" && key === prevKey) last.text += p.text;
    else out.push({ type: "text", text: p.text, marks });
    prevKey = key;
  }
  return out;
}

function lineEntry(ratio: number): FlatEntry {
  const lineHeight = lineHeightOf(ratio);
  const attrs: ParagraphAttrs = { id: newId(), borderBottom: true };
  if (lineHeight !== undefined) attrs.lineHeight = lineHeight;
  return { node: { type: "paragraph", attrs }, listType: null, depth: 0, bullet: false };
}

/**
 * The document from the items in reading order. The list indents are set after normalizing, which keeps only the
 * attributes the model knows, so they are not lost on the way.
 */
function docFromItems(items: Item[]): DocJSON {
  const doc = normalizeDoc(buildDoc(items.map((item) => item.entry)));
  const indents = new Map<string, number>();
  for (const item of items) if (item.indent !== undefined) indents.set(item.entry.node.attrs.id, item.indent);
  setListIndents(doc, indents);
  return doc;
}

function setListIndents(doc: DocJSON, indents: Map<string, number>): void {
  const visit = (list: DocList): void => {
    const own = list.content.flatMap((item) => item.content).flatMap((c) => (c.type === "paragraph" ? [indents.get(c.attrs.id)] : []));
    const measured = own.filter((v): v is number => v !== undefined);
    if (list.type === "bulletList" && measured.length) list.attrs = { indentPt: medianIndentPt(measured) };
    for (const item of list.content) for (const child of item.content) if (child.type !== "paragraph") visit(child);
  };
  for (const b of doc.content) if (b.type !== "paragraph") visit(b);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const k = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[k] : (sorted[k - 1] + sorted[k]) / 2;
}

function medianIndentPt(values: number[]): number {
  return clampIndentPt(Math.round(median(values) * 2) / 2);
}

const PAGE_NUMBER_RE = /^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i;

function withoutFurniture(pages: PageText[]): PageText[] {
  const pitch = medianPitch(pages);
  const width = contentWidthOf(pages);
  const footers = pages.map((p) => footerLines(p, pitch, width));
  const pagesWithText = new Map<string, number>();
  for (const set of footers) for (const text of new Set([...set].map(textOf))) pagesWithText.set(text, (pagesWithText.get(text) ?? 0) + 1);
  const cleaned = pages.map((p, i) => ({
    ...p,
    lines: p.lines.filter((l) => {
      const text = textOf(l);
      if (footers[i].has(l)) return !PAGE_NUMBER_RE.test(text) && (pagesWithText.get(text) ?? 0) < 2;
      return !(PAGE_NUMBER_RE.test(text) && l.y < HEADER_ZONE * p.height);
    }),
  }));
  return cleaned.some((p) => p.lines.length) ? cleaned : pages;
}

function textOf(line: Line): string {
  return lineText(line).trim();
}

function medianPitch(pages: PageText[]): number {
  const gaps = pages.flatMap((p) => p.lines.slice(1).map((l, i) => l.y - p.lines[i].y)).filter((g) => g > 0).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : Infinity;
}

function contentWidthOf(pages: PageText[]): number {
  const lines = pages.flatMap((p) => p.lines);
  const left = Math.min(...lines.map((l) => l.x0));
  return contentRight(lines, left, pages[0].width) - left;
}

function footerLines(page: PageText, pitch: number, width: number): Set<Line> {
  const out = new Set<Line>();
  let body: Line | undefined;
  for (const line of page.lines) {
    const footer =
      !!body &&
      line.y > (1 - FOOTER_ZONE) * page.height &&
      line.y - body.y > FOOTER_GAP * pitch &&
      line.x1 - line.x0 < FOOTER_SHORT * width;
    if (footer) out.add(line);
    else body = line;
  }
  return out;
}

/**
 * The margins from the text's place on the page: left and right from the outermost text, top from the first
 * line's top, bottom from the blank space under the last line. Inches, rounded to 0.05 and kept within 0.2-1.5.
 * Blank space on the right or bottom only bounds the margin from above (a short page, or lines that never reach
 * the right edge), so those margins are capped at the left / top margin: resumes use symmetric margins, and a
 * wider right margin than the original would rewrap every line.
 */
function pageSetupOf(pages: PageText[]): PageSetup {
  const first = pages.find((p) => p.lines.length) ?? pages[0];
  const lines = pages.flatMap((p) => p.lines);
  const left = Math.min(...lines.map((l) => l.x0));
  const right = contentRight(lines, left, first.width);
  const top = Math.min(...first.lines.map((l) => l.y - 0.8 * l.size));
  const bottom = first.height - Math.max(...first.lines.map((l) => l.y));
  const inches = (pt: number) => Math.min(1.5, Math.max(0.2, Math.round((pt / PT_PER_INCH) * 20) / 20));
  return {
    marginTop: inches(top),
    marginBottom: Math.min(inches(bottom), inches(top)),
    marginLeft: inches(left),
    marginRight: Math.min(inches(first.width - right), inches(left)),
  };
}
