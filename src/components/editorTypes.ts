import { DEFAULT_LINE_HEIGHT, type TabStop } from "@/lib/doc/types";

export type MarkName = "bold" | "italic" | "underline";
export type Align = "left" | "center" | "right" | "justify";
export type ListKind = "bullet" | "ordered";

export const FONT_SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28] as const;

export type DocCommands = {
  /** The editor's own undo history (the only undo for the document). Refocuses the editor. */
  undo(): void;
  redo(): void;
  toggleMark(mark: MarkName): void;
  setSize(pt: number): void;
  setFontFamily(family: string): void;
  setAlign(align: Align): void;
  toggleList(kind: ListKind): void;
  indent(): void;
  outdent(): void;
  setLineHeight(multiple: number | null): void;
  setTabStops(stops: TabStop[] | null): void;
  adjustSpaceBefore(deltaPt: number): void;
  adjustSpaceAfter(deltaPt: number): void;
  toggleBorderBottom(): void;
  insertHorizontalLine(): void;
  /**
   * Link the selection to href (http(s) or mailto:; anything else is ignored). With a caret inside a link, changes
   * that whole link; with a caret elsewhere, inserts href as linked text. null removes the link.
   */
  setLink(href: string | null): void;
  openLink(): void;
  clearFormatting(): void;
};

export type FormatState = {
  active: boolean;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontFamily: string | null;
  fontSize: number | null;
  align: Align;
  list: ListKind | null;
  lineHeight: number;
  borderBottom: boolean;
  tabStops: TabStop[] | null;
  link: string | null;
  canUndo: boolean;
  canRedo: boolean;
};

export const EMPTY_FORMAT_STATE: FormatState = {
  active: false,
  bold: false,
  italic: false,
  underline: false,
  fontFamily: null,
  fontSize: null,
  align: "left",
  list: null,
  lineHeight: DEFAULT_LINE_HEIGHT,
  borderBottom: false,
  tabStops: null,
  link: null,
  canUndo: false,
  canRedo: false,
};

export type DocSelection =
  | { kind: "section"; sectionId: string }
  | { kind: "entry"; sectionId: string; entryId: string }
  | { kind: "bullet"; sectionId: string; entryId: string; bulletId: string };

const noop = () => {};

export const NOOP_COMMANDS: DocCommands = {
  undo: noop,
  redo: noop,
  toggleMark: noop,
  setSize: noop,
  setFontFamily: noop,
  setAlign: noop,
  toggleList: noop,
  indent: noop,
  outdent: noop,
  setLineHeight: noop,
  setTabStops: noop,
  adjustSpaceBefore: noop,
  adjustSpaceAfter: noop,
  toggleBorderBottom: noop,
  insertHorizontalLine: noop,
  setLink: noop,
  openLink: noop,
  clearFormatting: noop,
};
