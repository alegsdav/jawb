"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Extension, type Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { Selection, TextSelection } from "@tiptap/pm/state";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { BulletFeedback } from "@/lib/analysis";
import type { Resume } from "@/lib/types";
import { withoutPending, type PendingMap, type PendingNewMap } from "@/lib/tutor/docBridge";
import { PAGE_DEFAULTS, type DocJSON, type PageSetup } from "@/lib/doc/types";
import { docEquals, normalizeDoc, normalizeHref } from "@/lib/doc/model";
import { docExtensions } from "@/lib/doc/extensions";
import { PAGE_HEIGHT_IN, PX_PER_IN, firstLineOnNextPage } from "@/lib/docRender";
import { resumeDoc, withDoc } from "@/lib/resume";
import { bulletInfo, pendingInfo } from "./docDecorations";
import {
  AiHighlights, TYPE_IN_KEY, paragraphPlainText, sameOptions, typeInDurationMs, type HighlightOptions, type PendingActions,
  type TypeInRequest,
} from "./aiHighlights";
import { BulletCommentCard } from "./BulletCommentCard";
import { RevertIcon } from "./icons";
import { FormatToolbar } from "./FormatToolbar";
import { selectionFor, formatAt, linkHref } from "./editorState";
import { LinkPopover, type LinkAnchor } from "./LinkPopover";
import { EMPTY_FORMAT_STATE, type DocCommands, type DocSelection, type FormatState } from "./editorTypes";

export type { DocCommands, DocSelection, FormatState } from "./editorTypes";
export { ResumeView } from "./ResumeView";

type Props = {
  value: Resume;
  onChange: (r: Resume, origin: "history" | "edit") => void;
  feedback?: Record<string, BulletFeedback>;
  showHighlights?: boolean;
  baseline?: Map<string, string> | null;
  showChanges?: boolean;
  onReject?: (bulletId: string) => void;
  onMeasure?: (m: { pages: number; overflowLines: number }) => void;
  actionsSlot?: HTMLElement | null;
  commentSlot?: HTMLElement | null;
  /** Put the caret at the end of a paragraph (a bullet's id), scroll to it and show its card. Pass a new object each time. */
  reveal?: { id: string; n: number } | null;
  quiet?: boolean;
  onSelectionChange?: (selection: DocSelection | null) => void;
  onPick?: (selection: DocSelection) => void;
  onEmptyPress?: () => void;
  commandsRef?: React.RefObject<DocCommands | null>;
  onFormatStateChange?: (s: FormatState) => void;
  /** Paragraph id to outline in the accent colour: the bullet (or entry's title line) the coaching panel is on. Editor only, never saved or printed. */
  focusId?: string | null;
  mode?: "master" | "job";
  suggestions?: PendingMap;
  onSuggestionsChange?: (next: PendingMap) => void;
  newSuggestions?: PendingNewMap;
  onAcceptNew?: (entryId: string) => void;
  onRejectNew?: (entryId: string) => void;
  /**
   * v2.5 §1.6: the paragraphs the tutor just put in (revealed word by word) and the flash for removed content. Read with
   * `value`: pass it in the same render as the new value it belongs to. Each `n` is revealed once.
   */
  typeIn?: TypeInRequest | null;
};

export type { TypeInRequest } from "./aiHighlights";

const EXTERNAL = "docExternal";

type LineBox = { top: number; bottom: number };

/**
 * The line boxes of the editor's text, as tops and bottoms in unscaled px from the page's top. Each text node has its own
 * size, so its box is its span's line-height (a 18pt name is taller than the 11pt contact line in its paragraph). A text
 * rect is the glyphs' box, centred in that line box. Measured on the screen and divided by the zoom, so the result does
 * not depend on it. Rects of one line are merged, so a line of several runs counts once.
 */
function lineBoxesOf(content: HTMLElement, pageEl: HTMLElement): LineBox[] {
  const page = pageEl.getBoundingClientRect();
  const scale = pageEl.offsetWidth > 0 ? page.width / pageEl.offsetWidth : 1;
  const boxes: LineBox[] = [];
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const span = node.parentElement;
    if (!span?.closest("p") || !node.textContent?.trim()) continue;
    const style = getComputedStyle(span);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.15;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) {
      if (r.height <= 0) continue;
      const top = (r.top - page.top) / scale - (lineHeight - r.height / scale) / 2;
      boxes.push({ top, bottom: top + lineHeight });
    }
  }
  return mergeLineBoxes(boxes);
}

function mergeLineBoxes(boxes: LineBox[]): LineBox[] {
  const merged: LineBox[] = [];
  for (const b of [...boxes].sort((x, y) => x.top - y.top)) {
    const last = merged[merged.length - 1];
    const same = last && Math.abs((b.top + b.bottom) / 2 - (last.top + last.bottom) / 2) < Math.min(b.bottom - b.top, last.bottom - last.top) / 2;
    if (same) {
      last.top = Math.min(last.top, b.top);
      last.bottom = Math.max(last.bottom, b.bottom);
    }
    else merged.push({ ...b });
  }
  return merged;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    docShortcuts: {
      clearFormatting: () => ReturnType;
    };
  }
}

const DocShortcuts = Extension.create({
  name: "docShortcuts",

  addCommands() {
    return {
      clearFormatting: () => ({ chain, editor }) => {
        const hadRule = !!editor.getAttributes("paragraph").borderBottom;
        const c = chain()
          .unsetAllMarks()
          .unsetTextAlign()
          .setLineHeight(null)
          .setSpaceBefore(null)
          .setSpaceAfter(null);
        if (hadRule) c.toggleBorderBottom();
        return c.run();
      },
    };
  },

  addKeyboardShortcuts() {
    return { "Mod-\\": () => this.editor.commands.clearFormatting() };
  },
});

const EXTENSIONS = [...docExtensions, AiHighlights, DocShortcuts];

function commandsFor(editor: Editor, openLink: () => void): DocCommands {
  const chain = () => editor.chain().focus();
  const adjust = (key: "spaceBefore" | "spaceAfter", delta: number) => {
    const cur = Number(editor.getAttributes("paragraph")[key] ?? 0);
    const next = Math.max(0, cur + delta) || null;
    if (key === "spaceBefore") chain().setSpaceBefore(next).run();
    else chain().setSpaceAfter(next).run();
  };
  return {
    undo: () => chain().undo().run(),
    redo: () => chain().redo().run(),
    toggleMark: (mark) => {
      if (mark === "bold") chain().toggleBold().run();
      else if (mark === "italic") chain().toggleItalic().run();
      else chain().toggleUnderline().run();
    },
    setSize: (pt) => chain().setFontSize(`${pt}pt`).run(),
    setFontFamily: (family) => chain().setFontFamily(family).run(),
    setAlign: (align) => chain().setTextAlign(align).run(),
    toggleList: (kind) => {
      if (kind === "bullet") chain().toggleBulletList().run();
      else chain().toggleOrderedList().run();
    },
    indent: () => chain().sinkListItem("listItem").run(),
    outdent: () => chain().liftListItem("listItem").run(),
    setLineHeight: (multiple) => chain().setLineHeight(multiple).run(),
    setTabStops: (stops) => chain().setTabStops(stops).run(),
    adjustSpaceBefore: (delta) => adjust("spaceBefore", delta),
    adjustSpaceAfter: (delta) => adjust("spaceAfter", delta),
    toggleBorderBottom: () => chain().toggleBorderBottom().run(),
    insertHorizontalLine: () => insertHorizontalLine(editor),
    clearFormatting: () => {
      editor.commands.focus();
      editor.commands.clearFormatting();
    },
    setLink: (href) => {
      if (href === null) {
        chain().extendMarkRange("link").unsetLink().run();
        return;
      }
      const safe = normalizeHref(href);
      if (!safe) return;
      if (!editor.state.selection.empty) {
        chain().setLink({ href: safe }).run();
      } else if (linkHref(editor.state)) {
        chain().extendMarkRange("link").setLink({ href: safe }).run();
      } else {
        chain()
          .insertContent({ type: "text", text: safe, marks: [{ type: "link", attrs: { href: safe } }] })
          .run();
      }
    },
    openLink,
  };
}

function insertHorizontalLine(editor: Editor) {
  const at = editor.state.selection.$from.after(1);
  editor
    .chain()
    .focus()
    .insertContentAt(at, [{ type: "paragraph", attrs: { borderBottom: true } }, { type: "paragraph" }])
    .setTextSelection(at + 3)
    .run();
}

/**
 * Replaces the whole document with `doc` as ONE undoable step, keeping the caret where it was (clamped).
 * Not reported back to the page: the page already has this value.
 */
function applyExternalDoc(editor: Editor, doc: DocJSON, typeIn?: TypeInRequest | null) {
  if (docEquals(doc, editor.getJSON() as DocJSON)) return;
  const node = editor.schema.nodeFromJSON(normalizeDoc(doc));
  const { state } = editor;
  const tr = closeHistory(state.tr.replaceWith(0, state.doc.content.size, node.content));
  const at = Math.min(state.selection.from, tr.doc.content.size);
  tr.setSelection(Selection.near(tr.doc.resolve(at)));
  tr.setMeta(EXTERNAL, true);
  // The reveal rides on the same transaction: it is drawn over the text this change put in (one undo step).
  if (typeIn) tr.setMeta(TYPE_IN_KEY, { request: typeIn });
  editor.view.dispatch(tr);
  editor.view.dispatch(closeHistory(editor.state.tr));
}

function replaceCaretText(editor: Editor, text: string) {
  const { $from } = editor.state.selection;
  const from = $from.start();
  const to = $from.end();
  const marks = $from.parent.firstChild?.marks ?? [];
  const tr = closeHistory(editor.state.tr);
  if (text) tr.replaceWith(from, to, editor.schema.text(text, marks));
  else tr.delete(from, to);
  tr.setSelection(TextSelection.create(tr.doc, from + text.length));
  editor.view.dispatch(tr);
}

function positionOfParagraph(doc: PMNode, id: string): number | null {
  let at: number | null = null;
  doc.descendants((node, pos) => {
    if (at !== null) return false;
    if (node.type.name === "paragraph" && node.attrs.id === id) at = pos;
    return at === null;
  });
  return at;
}

const REVERT_SIZE = 26;
type RevertSpot = { top: number; left: number };

/**
 * Where the revert arrow goes: centred on the caret paragraph's first line, just right of the paragraph's right edge
 * (in the page's right margin). The page's margin is narrower than the arrow on phones, and at the page's edge the
 * arrow stops there, so it then covers the end of a full first line. Measured on the screen and divided by the zoom,
 * so it does not depend on the zoom.
 */
function revertSpotAt(editor: Editor, pageEl: HTMLElement): RevertSpot | null {
  const { $from } = editor.state.selection;
  const para = editor.view.nodeDOM($from.before($from.depth));
  if (!(para instanceof HTMLElement)) return null;
  let line: { top: number; bottom: number };
  try {
    line = editor.view.coordsAtPos($from.start());
  } catch {
    return null;
  }
  const page = pageEl.getBoundingClientRect();
  const scale = pageEl.offsetWidth > 0 ? page.width / pageEl.offsetWidth : 1;
  const gap = window.matchMedia("(max-width: 639px)").matches ? 10 : 14;
  const right = (para.getBoundingClientRect().right - page.left) / scale;
  const mid = (line.top + line.bottom) / 2;
  return {
    top: (mid - page.top) / scale - REVERT_SIZE / 2,
    left: Math.min(right + gap, pageEl.offsetWidth - REVERT_SIZE),
  };
}

function RevertButton({ spot, onRevert }: { spot: RevertSpot; onRevert: () => void }) {
  const [tip, setTip] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const tipId = useId();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div className="doc-ui doc-revert" style={{ top: spot.top, left: spot.left }}>
      <button
        type="button"
        aria-label="Revert to master"
        aria-describedby={tip ? tipId : undefined}
        className="doc-revert-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onRevert}
        onMouseEnter={() => {
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setTip(true), 300);
        }}
        onMouseLeave={() => {
          window.clearTimeout(timer.current);
          setTip(false);
        }}
        onFocus={() => setTip(true)}
        onBlur={() => setTip(false)}
      >
        <RevertIcon />
      </button>
      {tip && (
        <span role="tooltip" id={tipId} className="doc-revert-tip float-dark">
          Revert to master
        </span>
      )}
    </div>
  );
}

type CaretState = { id: string | null; text: string; sel: DocSelection | null };
const NO_CARET: CaretState = { id: null, text: "", sel: null };
const EMPTY_FMT: Omit<FormatState, "active"> = {
  bold: false, italic: false, underline: false, fontFamily: EMPTY_FORMAT_STATE.fontFamily, fontSize: EMPTY_FORMAT_STATE.fontSize,
  align: "left", list: null, lineHeight: EMPTY_FORMAT_STATE.lineHeight, borderBottom: false, tabStops: null, link: null, canUndo: false, canRedo: false,
};

export function ResumeDocument({
  value, onChange, feedback, showHighlights = true, baseline, showChanges = true, onReject, onMeasure, actionsSlot,
  commentSlot, reveal, quiet = false, onSelectionChange, onPick, onEmptyPress, commandsRef, onFormatStateChange, focusId = null,
  mode = "job", suggestions, onSuggestionsChange, newSuggestions, onAcceptNew, onRejectNew, typeIn,
}: Props) {
  // The new-bullet rows call these; they are read at click time, so the rows always reach the page's current handlers.
  const newHandlers = useRef({ accept: onAcceptNew, reject: onRejectNew });
  newHandlers.current = { accept: onAcceptNew, reject: onRejectNew };
  const pendingActions = useMemo<PendingActions>(
    () => ({
      accept: (entryId) => newHandlers.current.accept?.(entryId),
      reject: (entryId) => newHandlers.current.reject?.(entryId),
    }),
    [],
  );
  const [selActive, setSelActive] = useState(false);
  const [caret, setCaret] = useState<CaretState>(NO_CARET);
  const [fmt, setFmt] = useState<Omit<FormatState, "active">>(EMPTY_FMT);
  const [editing, setEditing] = useState<{ pos: number; href: string } | null>(null);
  const [bubble, setBubble] = useState<{ pos: number; href: string } | null>(null);
  const [, setViewTick] = useState(0);
  const openLinkRef = useRef<() => void>(() => {});

  const canvasRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [page2Top, setPage2Top] = useState<number | null>(null);
  const valueRef = useRef<Resume>(value);
  const lastEmitted = useRef<Resume>(value);
  const typeInRef = useRef<TypeInRequest | null>(null);
  typeInRef.current = typeIn ?? null;
  const typeInSeen = useRef(0);
  const typeInTimer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(typeInTimer.current), []);
  const caretRef = useRef<CaretState>(NO_CARET);
  const latest = useRef({ onChange, onSelectionChange, onFormatStateChange });
  latest.current = { onChange, onSelectionChange, onFormatStateChange };

  // useEditor re-applies its options (resetting the view's selection to the editor state) whenever an option
  // is a new object, so the initial content and the editor props are created once.
  const [initialContent] = useState(() => resumeDoc(value));
  const [editorProps] = useState(() => ({
    attributes: { class: "doc-editor", spellcheck: "true", role: "textbox", "aria-multiline": "true", "aria-label": "Resume" },
    handleDOMEvents: {
      focus: () => {
        setSelActive(true);
        return false;
      },
    },
  }));
  const editor = useEditor({
    immediatelyRender: false,
    extensions: EXTENSIONS,
    content: initialContent,
    editorProps,
    onUpdate: ({ editor: ed, transaction }) => {
      if (transaction.getMeta(EXTERNAL)) return;
      // normalizeDoc drops the editor's default link attrs (target, rel), so stored links hold only the href.
      const next = withDoc(valueRef.current, normalizeDoc(ed.getJSON()));
      lastEmitted.current = next;
      valueRef.current = next;
      latest.current.onChange(next, isHistoryTransaction(transaction) ? "history" : "edit");
    },
    onTransaction: ({ editor: ed, transaction }) => {
      setFmt(formatAt(ed));
      syncCaret(ed, transaction.docChanged);
      syncBubble(ed);
    },
  });

  function syncBubble(ed: Editor) {
    const { selection } = ed.state;
    const mark = selection.empty ? selection.$from.marks().find((m) => m.type.name === "link") : undefined;
    const next = mark ? { pos: selection.from, href: String(mark.attrs.href) } : null;
    setBubble((prev) => (prev?.pos === next?.pos && prev?.href === next?.href ? prev : next));
  }

  function openLink() {
    if (!editor) return;
    setSelActive(true);
    setEditing({ pos: editor.state.selection.from, href: linkHref(editor.state) ?? "" });
  }
  openLinkRef.current = openLink;

  function syncCaret(ed: Editor, docChanged: boolean) {
    const para = ed.state.selection.$from.parent;
    const id = (para.attrs.id as string | null) ?? null;
    const text = paragraphPlainText(para);
    const prev = caretRef.current;
    const sel = docChanged || prev.id !== id ? (id ? selectionFor(ed.getJSON() as DocJSON, id) : null) : prev.sel;
    if (prev.id === id && prev.text === text && prev.sel === sel) return;
    const next = { id, text, sel };
    caretRef.current = next;
    setCaret(next);
  }

  const commands = useMemo(() => (editor ? commandsFor(editor, () => openLinkRef.current()) : null), [editor]);

  // The link box and bubble follow scrolling and resizing (their anchor is a viewport position).
  useEffect(() => {
    if (!editing && !bubble) return;
    const bump = () => setViewTick((t) => t + 1);
    window.addEventListener("scroll", bump, true);
    window.addEventListener("resize", bump);
    return () => {
      window.removeEventListener("scroll", bump, true);
      window.removeEventListener("resize", bump);
    };
  }, [editing, bubble]);

  const anchorAt = (pos: number): LinkAnchor | null => {
    if (!editor) return null;
    try {
      const c = editor.view.coordsAtPos(pos);
      return { top: c.top, bottom: c.bottom, left: c.left };
    } catch {
      return null;
    }
  };

  useEffect(() => {
    valueRef.current = value;
    if (!editor || value === lastEmitted.current) return;
    lastEmitted.current = value;
    const req = typeInRef.current;
    const reveal = req && req.n !== typeInSeen.current ? req : null;
    if (reveal) typeInSeen.current = reveal.n;
    applyExternalDoc(editor, resumeDoc(value), reveal);
    if (!reveal) return;
    window.clearTimeout(typeInTimer.current);
    typeInTimer.current = window.setTimeout(() => {
      if (editor.isDestroyed) return;
      editor.view.dispatch(editor.state.tr.setMeta(TYPE_IN_KEY, { clear: true }).setMeta("addToHistory", false));
    }, typeInDurationMs(editor.state.doc, reveal) + 50);
  }, [value, editor]);

  // AI highlights: options change the decorations only, never the document or its history.
  // Only real changes dispatch: a transaction from a re-render can land between the browser moving the caret
  // (arrow keys) and ProseMirror reading it, and would put the caret back.
  const lastHighlights = useRef<HighlightOptions | null>(null);
  useEffect(() => {
    const opts: HighlightOptions = {
      feedback, showHighlights, baseline, showChanges, quiet, focusId, mode,
      pending: suggestions, pendingNew: newSuggestions, pendingActions,
    };
    if (!editor || (lastHighlights.current && sameOptions(lastHighlights.current, opts))) return;
    lastHighlights.current = opts;
    editor.commands.setHighlightOptions(opts);
  }, [editor, feedback, showHighlights, baseline, showChanges, quiet, focusId, mode, suggestions, newSuggestions, pendingActions]);

  useEffect(() => {
    if (mode !== "master" || !focusId || !editor) return;
    const at = positionOfParagraph(editor.state.doc, focusId);
    if (at === null) return;
    (editor.view.nodeDOM(at) as HTMLElement | null)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusId, mode, editor]);

  useEffect(() => {
    const outside = (t: EventTarget | null) => {
      const n = t as Node | null;
      if (!n || (t as Element | null)?.closest?.("[data-doc-keep-selection]")) return false;
      return !canvasRef.current?.contains(n) && !actionsSlot?.contains(n) && !commentSlot?.contains(n);
    };
    const onDown = (e: PointerEvent) => {
      if (outside(e.target)) setSelActive(false);
    };
    const onFocus = (e: FocusEvent) => {
      if (outside(e.target)) setSelActive(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("focusin", onFocus);
    };
  }, [actionsSlot, commentSlot]);

  // A reveal request puts the caret at the end of its paragraph, shows its card and scrolls to it. A paragraph with a
  // link (the Contact row) is only scrolled to: a caret inside the link would open the link box.
  useEffect(() => {
    if (!reveal || !editor) return;
    let found: { pos: number; size: number; linked: boolean } | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (found) return false;
      if (node.type.name === "paragraph" && node.attrs.id === reveal.id) {
        let linked = false;
        node.descendants((child) => {
          if (child.marks.some((m) => m.type.name === "link")) linked = true;
          return !linked;
        });
        found = { pos, size: node.nodeSize, linked };
      }
      return !found;
    });
    if (!found) return;
    const hit: { pos: number; size: number; linked: boolean } = found;
    if (!hit.linked) {
      editor.chain().focus().setTextSelection(hit.pos + hit.size - 1).run();
      setSelActive(true);
    }
    (editor.view.nodeDOM(hit.pos) as HTMLElement | null)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [reveal, editor]);

  useEffect(() => {
    const el = contentRef.current;
    const pageEl = pageRef.current;
    if (!el || !pageEl || !onMeasure) return;
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth < 600) return; // reflowed phone layout isn't page-accurate
      const page = valueRef.current.page ?? PAGE_DEFAULTS;
      const usable = PAGE_HEIGHT_IN * PX_PER_IN - (page.marginTop + page.marginBottom) * PX_PER_IN;
      const h = el.scrollHeight;
      // Lines are counted from their own boxes: a 9pt line is shorter than an 11pt one, so a height gives the wrong count.
      const pageBottom = (PAGE_HEIGHT_IN - page.marginBottom) * PX_PER_IN;
      const overflowLines = lineBoxesOf(el, pageEl).filter((b) => b.bottom > pageBottom).length;
      onMeasure({ pages: Math.max(1, Math.ceil(h / usable)), overflowLines });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onMeasure]);

  // Page 2 starts at the first line that does not fit above the bottom margin (the PDF moves that line whole). The
  // line boxes change with every edit, with a resize or a font load, so the marker is measured again on each.
  const marginBottom = value.page?.marginBottom ?? PAGE_DEFAULTS.marginBottom;
  useEffect(() => {
    const content = contentRef.current;
    const pageEl = pageRef.current;
    if (!editor || !content || !pageEl) return;
    const measure = () => {
      if (content.offsetWidth < 600) return setPage2Top(null);
      const pageBottom = (PAGE_HEIGHT_IN - marginBottom) * PX_PER_IN;
      setPage2Top(firstLineOnNextPage(lineBoxesOf(content, pageEl), pageBottom));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(content);
    editor.on("update", measure);
    const fonts = document.fonts;
    fonts?.addEventListener?.("loadingdone", measure);
    void fonts?.ready.then(measure);
    return () => {
      ro.disconnect();
      editor.off("update", measure);
      fonts?.removeEventListener?.("loadingdone", measure);
    };
  }, [editor, marginBottom]);

  useEffect(() => {
    if (!commandsRef) return;
    commandsRef.current = commands;
    return () => {
      commandsRef.current = null;
    };
  }, [commandsRef, commands]);

  const page: PageSetup = value.page ?? PAGE_DEFAULTS;
  const fmtState = useMemo<FormatState>(() => ({ ...fmt, active: selActive }), [fmt, selActive]);
  const sel = selActive ? caret.sel : null;
  const selKey = JSON.stringify(sel);
  const lastSel = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (lastSel.current === selKey) return;
    lastSel.current = selKey;
    latest.current.onSelectionChange?.(sel);
  }, [selKey, sel]);

  const fmtKey = JSON.stringify(fmtState);
  const lastFmt = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (lastFmt.current === fmtKey) return;
    lastFmt.current = fmtKey;
    latest.current.onFormatStateChange?.(fmtState);
  }, [fmtKey, fmtState]);

  // On narrow screens the comment card is a bottom sheet that can cover the bullet being edited. Once the
  // card has rendered, scroll the caret's paragraph into view. Desktop never scrolls on selection.
  const cardId = sel?.kind === "bullet" ? caret.id : null;
  useEffect(() => {
    if (!cardId || !editor || window.innerWidth >= 1024) return;
    const frame = requestAnimationFrame(() => {
      if (!document.querySelector(`[data-comment-for="${cardId}"]`)) return;
      const { $from } = editor.state.selection;
      (editor.view.nodeDOM($from.before($from.depth)) as HTMLElement | null)?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [cardId, editor]);

  const revertInfo = cardId && showChanges && !quiet && baseline ? bulletInfo(cardId, caret.text, { baseline }) : null;
  const revertTo = revertInfo?.changed ? revertInfo.original : undefined;
  const revertOn = revertTo !== undefined && !!editor && !!commands;
  const [revertSpot, setRevertSpot] = useState<RevertSpot | null>(null);
  // Measured on every render (the caret, its text, the zoom and the page's size all reach here through one), and stored
  // only when it moved, so it cannot loop. Before paint, so the arrow never shows in the wrong place. No dependency
  // list on purpose: a zoom change moves the line without changing any value listed here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const pageEl = pageRef.current;
    const next = revertOn && editor && pageEl ? revertSpotAt(editor, pageEl) : null;
    setRevertSpot((prev) => (prev?.top === next?.top && prev?.left === next?.left ? prev : next));
  });
  // A resize reflows the text and moves the first line: measure again. The page's own size changes with its reflow.
  useEffect(() => {
    if (!revertOn) return;
    const bump = () => setViewTick((t) => t + 1);
    const pageEl = pageRef.current;
    const ro = pageEl ? new ResizeObserver(bump) : null;
    if (pageEl) ro?.observe(pageEl);
    window.addEventListener("resize", bump);
    return () => {
      window.removeEventListener("resize", bump);
      ro?.disconnect();
    };
  }, [revertOn]);

  /**
   * A click (pointer up) on the canvas. On a paragraph: the bullet or entry under the pointer is picked (read from the
   * click's own position, so re-clicking the bullet the caret is already in still counts). On the empty canvas, outside
   * any paragraph: onEmptyPress. Buttons, links and fields inside the canvas are left alone.
   */
  function canvasPress(e: React.PointerEvent<HTMLDivElement>) {
    const t = e.target as Element;
    if (t.closest?.("button, a, input, select, textarea, [role='menu'], [role='dialog']")) return;
    if (!t.closest?.(".ProseMirror p, .ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4")) {
      onEmptyPress?.();
      return;
    }
    if (!editor || !onPick) return;
    const hit = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
    const id = hit ? ((editor.state.doc.resolve(hit.pos).parent.attrs.id as string | null) ?? null) : null;
    const sel = id ? selectionFor(editor.getJSON() as DocJSON, id) : null;
    if (sel) onPick(sel);
  }

  const editAnchor = editing ? anchorAt(editing.pos) : null;
  const bubbleAnchor = bubble && selActive && !editing ? anchorAt(bubble.pos) : null;

  const toolbar =
    actionsSlot && commands
      ? createPortal(<FormatToolbar fmt={fmtState} commands={commands} />, actionsSlot)
      : null;

  function dropSuggestion(bulletId: string) {
    if (suggestions && onSuggestionsChange) onSuggestionsChange(withoutPending(suggestions, bulletId));
  }

  function acceptCard(bulletId: string, text: string) {
    if (editor) replaceCaretText(editor, text);
    if (mode === "master") dropSuggestion(bulletId);
  }

  function rejectCard(bulletId: string) {
    dropSuggestion(bulletId);
  }

  const card =
    commentSlot && cardId && commands
      ? createPortal(
          <BulletCommentCard
            bulletId={cardId}
            info={
              mode === "master"
                ? pendingInfo(bulletInfo(cardId, caret.text, {}), suggestions?.[cardId])
                : bulletInfo(cardId, caret.text, { feedback, baseline })
            }
            showChanges={mode === "master" ? false : showChanges}
            context={mode === "master" ? "master" : "job"}
            quiet={quiet}
            onAccept={(text) => acceptCard(cardId, text)}
            onReject={mode === "master" ? rejectCard : onReject}
            onClose={() => setSelActive(false)}
            onSelectPlaceholder={(start, length) => selectInCaret(start, length)}
          />,
          commentSlot,
        )
      : null;

  function selectInCaret(start: number, length: number) {
    if (!editor) return;
    const from = editor.state.selection.$from.start() + start;
    editor.chain().focus().setTextSelection({ from, to: from + length }).run();
  }

  return (
    <>
      {toolbar}
      <div
        ref={canvasRef}
        className="doc-canvas"
        onPointerDownCapture={() => setSelActive(true)}
        onPointerUp={canvasPress}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
            e.preventDefault();
            openLink();
            return;
          }
          if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) setSelActive(false);
        }}
      >
        <div ref={pageRef} className="doc-page" style={{ padding: `${page.marginTop}in ${page.marginRight}in ${page.marginBottom}in ${page.marginLeft}in` }}>
          {page2Top !== null && (
            <div aria-hidden className="doc-pagebreak" style={{ top: page2Top }}>
              <span>Page 2</span>
            </div>
          )}
          <div ref={contentRef} className="doc-content">
            <EditorContent editor={editor} />
          </div>
          {revertOn && revertSpot && (
            <RevertButton
              spot={revertSpot}
              onRevert={() => {
                if (!editor || revertTo === undefined) return;
                replaceCaretText(editor, revertTo);
                editor.commands.focus();
              }}
            />
          )}
        </div>
      </div>
      {card}
      {editing && editAnchor && commands && (
        <LinkPopover
          anchor={editAnchor}
          mode="edit"
          href={editing.href}
          onApply={(raw) => {
            const href = normalizeHref(raw);
            if (!href) return false;
            commands.setLink(href);
            setEditing(null);
            return true;
          }}
          onRemove={() => {
            commands.setLink(null);
            setEditing(null);
          }}
          onEdit={() => {}}
          onClose={(refocus) => {
            setEditing(null);
            if (refocus) editor?.commands.focus();
          }}
        />
      )}
      {!editing && bubble && selActive && bubbleAnchor && commands && (
        <LinkPopover
          anchor={bubbleAnchor}
          mode="bubble"
          href={bubble.href}
          onApply={() => false}
          onRemove={() => commands.setLink(null)}
          onEdit={() => setEditing(bubble)}
          onClose={() => {}}
        />
      )}
    </>
  );
}

