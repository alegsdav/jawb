import { zipSync, strToU8 } from "fflate";
import { localToday } from "@/lib/dates";
import { downloadBaseName } from "@/lib/fileName";
import { flattenDoc } from "@/lib/doc/model";
import { headingPredicate } from "@/lib/doc/outline";
import { DEFAULT_FONT_FAMILY, type DocText } from "@/lib/doc/types";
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
  return downloadBaseName([name, company?.trim() || title, "Cover letter", localToday(date)]);
}

export function coverLetterFont(resume: Resume): { fontFamily: string; sizePt: number } {
  const doc = resumeDoc(resume);
  const isHeading = headingPredicate(doc);
  const body = flattenDoc(doc).find((p) => p.text.trim() !== "" && !isHeading(p));
  const run = body?.node.content?.find((n): n is DocText => n.type === "text" && n.text.trim() !== "");
  const style = styleOf(run?.marks);
  return { fontFamily: style.fontFamily || DEFAULT_FONT_FAMILY, sizePt: style.sizePt };
}

export function coverLetterLayout(resume: Resume): CoverLetterLayout {
  const page = pageOf(resume);
  return {
    name: resume.header.name,
    ...coverLetterFont(resume),
    margins: { top: page.marginTop, right: page.marginRight, bottom: page.marginBottom, left: page.marginLeft },
  };
}

function escapeXml(s: string): string {
  return s.replace(XML_ILLEGAL, "").replace(/[&<>"']/g, (c) => XML_ESCAPES[c]);
}

function paragraphXml(lines: string[], rPr: string): string {
  const text = lines.map((line) => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`).join("<w:br/>");
  return `<w:p><w:pPr><w:spacing w:after="${PARAGRAPH_GAP_TWIPS}"/></w:pPr><w:r><w:rPr>${rPr}</w:rPr>${text}</w:r></w:p>`;
}

export function coverLetterDocx(text: string, opts: { fontFamily: string; sizePt: number; margins: Margins }): Uint8Array {
  const font = escapeXml(opts.fontFamily);
  const halfPoints = Math.round(opts.sizePt * 2);
  const rPr = `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/><w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`;
  const twips = (inches: number) => Math.round(inches * TWIPS_PER_INCH);
  const { top, right, bottom, left } = opts.margins;
  const paragraphs = coverLetterParagraphs(text).map((lines) => paragraphXml(lines, rPr));
  const body = paragraphs.length ? paragraphs.join("") : `<w:p><w:pPr><w:spacing w:after="${PARAGRAPH_GAP_TWIPS}"/></w:pPr></w:p>`;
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
