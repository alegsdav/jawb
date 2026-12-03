/**
 * The resume document (resume version 4): a plain rich-text document, like a Google Doc. It is the source of
 * truth for what the resume says and how it looks. There are no sections, line kinds or required spacing:
 * every paragraph is just a paragraph (optionally inside a bullet or numbered list) with explicit formatting.
 *
 * The JSON is TipTap's document JSON for the extensions in src/lib/doc/extensions.ts, so the editor reads and
 * writes it directly, and the read-only view, the PDF, the importers and the AI helpers read the same JSON.
 *
 * The AI features still need to know what is a "bullet", an "entry" or a "section heading". That is DERIVED
 * from the document by outlineFromDoc (src/lib/doc/outline.ts) and cached on the Resume as `header` +
 * `sections` (see withDoc in src/lib/resume.ts). The derived ids are paragraph ids, so AI feedback, facts and
 * the "changed from master" baseline stay attached to the paragraph they were about.
 */

export type DocMark =
  | { type: "bold" }
  | { type: "italic" }
  | { type: "underline" }
  | { type: "textStyle"; attrs: { fontSize?: string | null; fontFamily?: string | null } }
  /** A hyperlink. href is always http(s): or mailto: (normalizeDoc drops anything else). */
  | { type: "link"; attrs: { href: string } };

export type DocText = { type: "text"; text: string; marks?: DocMark[] };
/**
 * A tab. In a paragraph without tabStops, the LAST tab of a line pushes everything after it to the right margin (how
 * a resume puts the location or dates on the right of "Company ⇥ City, ST"), and earlier tabs go to the next 0.5in.
 * In a paragraph with tabStops, each tab goes to the stop it reaches (see tabStopLayout in src/lib/docRender.ts).
 */
export type DocTab = { type: "tab" };
export type DocHardBreak = { type: "hardBreak" };
export type DocInline = DocText | DocTab | DocHardBreak;

export type ParagraphAttrs = {
  id: string;
  textAlign?: "left" | "center" | "right" | "justify" | null;
  spaceBefore?: number | null;
  spaceAfter?: number | null;
  lineHeight?: number | null;
  /**
   * A thin full-width line under the paragraph (Docs: paragraph border bottom). A horizontal line is an empty
   * paragraph with this set: there is no separate rule node, so every merge and save keeps it.
   */
  borderBottom?: boolean | null;
  tabStops?: TabStop[] | null;
};

export type TabStopAlign = "left" | "center" | "right";
export type TabStop = { pos: number; align: TabStopAlign };
export const TAB_STOP_MAX_PT = 720;
export const MAX_TAB_STOPS = 20;

export type DocParagraph = { type: "paragraph"; attrs: ParagraphAttrs; content?: DocInline[] };
export type DocListItem = { type: "listItem"; content: (DocParagraph | DocList)[] };

export const LIST_NUMBER_TYPES = ["1", "a", "A", "i", "I"] as const;
export type ListNumberType = (typeof LIST_NUMBER_TYPES)[number];

export const LIST_INDENT_RANGE_PT = { min: 6, max: 144 } as const;
export const clampIndentPt = (pt: number): number =>
  Math.min(LIST_INDENT_RANGE_PT.max, Math.max(LIST_INDENT_RANGE_PT.min, pt));

export type ListAttrs = { start?: number; type?: ListNumberType | null; indentPt?: number | null };
export type DocList =
  | { type: "bulletList"; attrs?: { indentPt?: number | null }; content: DocListItem[] }
  | { type: "orderedList"; attrs?: ListAttrs; content: DocListItem[] };
export type DocBlock = DocParagraph | DocList;
export type DocJSON = { type: "doc"; content: DocBlock[] };

export type PageSetup = { marginTop: number; marginBottom: number; marginLeft: number; marginRight: number };

export const PAGE_DEFAULTS: PageSetup = { marginTop: 0.5, marginBottom: 0.5, marginLeft: 0.6, marginRight: 0.6 };
export const DEFAULT_FONT_FAMILY = "Calibri";
export const DEFAULT_FONT_SIZE_PT = 11;
export const DEFAULT_LINE_HEIGHT = 1.15;

export type FlatParagraph = {
  id: string;
  node: DocParagraph;
  text: string;
  listType: "bulletList" | "orderedList" | null;
  listAttrs?: ListAttrs;
  depth: number;
  bullet: boolean;
};
