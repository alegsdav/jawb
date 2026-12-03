import { zipSync, strToU8 } from "fflate";
import { localToday } from "@/lib/dates";
import { capPart, downloadBaseName } from "@/lib/fileName";
import { flattenDoc } from "@/lib/doc/model";
import { DEFAULT_FONT_FAMILY, DEFAULT_FONT_SIZE_PT, PAGE_DEFAULTS } from "@/lib/doc/types";
import { pageOf, styleOf } from "@/lib/docRender";
import { resumeDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";

export type Margins = { top: number; right: number; bottom: number; left: number };

export type CoverLetterLayout = {
  name: string;
  fontFamily: string;
  sizePt: number;
  margins: Margins;
};

const TWIPS_PER_INCH = 1440;
const PARAGRAPH_GAP_TWIPS = 240;
export const COVER_LETTER_LINE_HEIGHT = 1.25;
const PARAGRAPH_SPACING = `w:after="${PARAGRAPH_GAP_TWIPS}" w:line="${Math.round(240 * COVER_LETTER_LINE_HEIGHT)}" w:lineRule="auto"`;
const PDF_TAB = "    ";
const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function coverLetterParagraphs(text: string): string[][] {
  const paragraphs: string[][] = [];
  let current: string[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (line === "") {
      if (current.length) paragraphs.push(current);
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.length) paragraphs.push(current);
  return paragraphs;
}

export function coverLetterFileBase({ name, company, title, date }: {
  name?: string | null;
  company?: string | null;
  title?: string | null;
  date: Date;
}): string {
  return downloadBaseName([capPart(name), capPart(company?.trim() || title), "Cover letter", localToday(date)]);
}

export function coverLetterFont(resume: Resume | null): { fontFamily: string; sizePt: number } {
  const chars = new Map<string, { fontFamily: string; sizePt: number; count: number }>();
  for (const p of resume ? flattenDoc(resumeDoc(resume)) : []) {
    for (const n of p.node.content ?? []) {
      if (n.type !== "text" || !n.text) continue;
      const style = styleOf(n.marks);
      const key = JSON.stringify([style.fontFamily, style.sizePt]);
      const entry = chars.get(key) ?? { fontFamily: style.fontFamily, sizePt: style.sizePt, count: 0 };
      entry.count += n.text.length;
      chars.set(key, entry);
    }
  }
  let best: { fontFamily: string; sizePt: number; count: number } | null = null;
  for (const entry of chars.values()) if (!best || entry.count > best.count) best = entry;
  return best
    ? { fontFamily: best.fontFamily || DEFAULT_FONT_FAMILY, sizePt: best.sizePt }
    : { fontFamily: DEFAULT_FONT_FAMILY, sizePt: DEFAULT_FONT_SIZE_PT };
}

export function coverLetterLayout(resume: Resume | null): CoverLetterLayout {
  const page = resume ? pageOf(resume) : PAGE_DEFAULTS;
  return {
    name: resume?.header.name ?? "",
    ...coverLetterFont(resume),
    margins: { top: page.marginTop, right: page.marginRight, bottom: page.marginBottom, left: page.marginLeft },
  };
}

function escapeXml(s: string): string {
  return s.replace(XML_ILLEGAL, "").replace(/[&<>"']/g, (c) => XML_ESCAPES[c]);
}

export function coverLetterPdfLine(line: string): string {
  return line.replace(XML_ILLEGAL, "").replace(/\t/g, PDF_TAB);
}

function lineXml(line: string): string {
  return line.split("\t").map((piece) => `<w:t xml:space="preserve">${escapeXml(piece)}</w:t>`).join("<w:tab/>");
}

function paragraphXml(lines: string[], rPr: string): string {
  const text = lines.map(lineXml).join("<w:br/>");
  return `<w:p><w:pPr><w:spacing ${PARAGRAPH_SPACING}/></w:pPr><w:r><w:rPr>${rPr}</w:rPr>${text}</w:r></w:p>`;
}

export function coverLetterDocx(text: string, opts: { fontFamily: string; sizePt: number; margins: Margins }): Uint8Array {
  const font = escapeXml(opts.fontFamily);
  const halfPoints = Math.round(opts.sizePt * 2);
  const rPr = `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/><w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`;
  const twips = (inches: number) => Math.round(inches * TWIPS_PER_INCH);
  const { top, right, bottom, left } = opts.margins;
  const paragraphs = coverLetterParagraphs(text).map((lines) => paragraphXml(lines, rPr));
  const body = paragraphs.length ? paragraphs.join("") : `<w:p><w:pPr><w:spacing ${PARAGRAPH_SPACING}/></w:pPr></w:p>`;
  const sectPr = `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="${twips(top)}" w:right="${twips(right)}" w:bottom="${twips(bottom)}" w:left="${twips(left)}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}${sectPr}</w:body></w:document>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return zipSync({
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(rels),
    "word/document.xml": strToU8(documentXml),
  });
}

export function coverLetterTxt(text: string): string {
  const normalised = text.replace(/\r\n?/g, "\n");
  return normalised.endsWith("\n") ? normalised : `${normalised}\n`;
}
