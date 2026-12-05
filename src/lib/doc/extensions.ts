import { type Command, type Extensions, Extension, Node, getSchema, markPasteRule } from "@tiptap/core";
import { Fragment, type Node as PMNode, type ResolvedPos } from "@tiptap/pm/model";
import { type EditorState, NodeSelection, Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { FontSize, TextStyle } from "@tiptap/extension-text-style";
import Link from "@tiptap/extension-link";
import { TextAlign } from "@tiptap/extension-text-align";
import StarterKit from "@tiptap/starter-kit";
import { paragraphStrutPt, tabGapPx, tabGapsPxFor } from "../docRender";
import { cssFontStack } from "./fonts";
import { cleanTabStops, formatTabStops, normalizeHref, parseTabStops } from "./model";
import { DEFAULT_FONT_SIZE_PT, type DocJSON, type TabStop, clampIndentPt } from "./types";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    paragraphFormat: {
      setSpaceBefore: (pt: number | null) => ReturnType;
      setSpaceAfter: (pt: number | null) => ReturnType;
      setLineHeight: (multiple: number | null) => ReturnType;
      setTabStops: (stops: TabStop[] | null) => ReturnType;
      toggleBorderBottom: () => ReturnType;
      insertHorizontalLine: () => ReturnType;
    };
    docFontFamily: {
      setFontFamily: (family: string) => ReturnType;
      unsetFontFamily: () => ReturnType;
    };
  }
}

const ID_CHARS = 8;
const ID_RADIX = 36;

export function newParagraphId(taken: Set<string>): string {
  for (;;) {
    const id = Math.random().toString(ID_RADIX).slice(2, 2 + ID_CHARS).padEnd(ID_CHARS, "0");
    if (!taken.has(id)) return id;
  }
}

export function findIdFixes(doc: PMNode): { pos: number; id: string }[] {
  const existing = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === "paragraph" && node.attrs.id) existing.add(node.attrs.id as string);
    return true;
  });
  const seen = new Set<string>();
  const taken = new Set(existing);
  const fixes: { pos: number; id: string }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") return true;
    const id = node.attrs.id as string | null;
    if (id && !seen.has(id)) {
      seen.add(id);
      return true;
    }
    const fresh = newParagraphId(taken);
    taken.add(fresh);
    seen.add(fresh);
    fixes.push({ pos, id: fresh });
    return true;
  });
  return fixes;
}

function idFixTransaction(state: EditorState): Transaction | null {
  const fixes = findIdFixes(state.doc);
  if (!fixes.length) return null;
  const tr = state.tr;
  for (const { pos, id } of fixes) {
    const node = tr.doc.nodeAt(pos);
    if (node) tr.setNodeMarkup(pos, undefined, { ...node.attrs, id });
  }
  return tr;
}

const idKey = new PluginKey("paragraphIds");
const strutKey = new PluginKey("paragraphStrut");
const listIndentKey = new PluginKey("listIndent");
/** The indent of a list level the CSS gives it (.doc-content ul/ol: 0.5in), in points. */
const EDITOR_LIST_STEP_PT = 36;

const ParagraphFormat = Extension.create({
  name: "paragraphFormat",

  addGlobalAttributes() {
    return [
      {
        types: ["paragraph"],
        attributes: {
          id: {
            default: null,
            parseHTML: (element: HTMLElement) => element.getAttribute("data-id") || null,
            renderHTML: (attrs: { id?: string | null }) => (attrs.id ? { "data-id": attrs.id } : {}),
          },
          // Padding, not margin: adjacent margins collapse in CSS (12pt after + 6pt before would show 12pt), but Word and
          // the PDF add them. Pasted HTML may carry only a margin-top, so that is the fallback.
          spaceBefore: {
            default: null,
            // Word's pasted HTML often writes `padding: 0in` beside a real margin-top, so a zero padding falls back too.
            parseHTML: (element: HTMLElement) =>
              ptFromStyle(element.style.paddingTop) || ptFromStyle(element.style.marginTop),
            renderHTML: (attrs: { spaceBefore?: number | null }) =>
              attrs.spaceBefore == null ? {} : { style: `padding-top: ${attrs.spaceBefore}pt` },
          },
          spaceAfter: {
            default: null,
            parseHTML: (element: HTMLElement) => ptFromStyle(element.style.marginBottom),
            renderHTML: (attrs: { spaceAfter?: number | null }) =>
              attrs.spaceAfter == null ? {} : { style: `margin-bottom: ${attrs.spaceAfter}pt` },
          },
          lineHeight: {
            default: null,
            parseHTML: (element: HTMLElement) => numberFrom(element.style.lineHeight),
            renderHTML: (attrs: { lineHeight?: number | null }) =>
              attrs.lineHeight == null ? {} : { style: `line-height: ${attrs.lineHeight}` },
          },
          borderBottom: {
            default: null,
            parseHTML: (element: HTMLElement) => (element.style.borderBottom ? true : null),
            renderHTML: (attrs: { borderBottom?: boolean | null }) =>
              attrs.borderBottom ? { style: "border-bottom: 1px solid currentColor; padding-bottom: 1px" } : {},
          },
          tabStops: {
            default: null,
            parseHTML: (element: HTMLElement) => parseTabStops(element.getAttribute("data-tabs")),
            renderHTML: (attrs: { tabStops?: TabStop[] | null }) =>
              attrs.tabStops?.length ? { "data-tabs": formatTabStops(attrs.tabStops) } : {},
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setSpaceBefore: (pt) => setParagraphAttrs({ spaceBefore: pt }),
      setSpaceAfter: (pt) => setParagraphAttrs({ spaceAfter: pt }),
      setLineHeight: (multiple) => setParagraphAttrs({ lineHeight: multiple }),
      // Cleaned here too, so a command can never store stops the schema would not keep.
      setTabStops: (stops) => setParagraphAttrs({ tabStops: stops ? (cleanTabStops(stops) ?? null) : null }),
      toggleBorderBottom: () => toggleParagraphBorder(),
      insertHorizontalLine: () => insertHorizontalLineAtCursor(),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: strutKey,
        state: {
          init: (_config, state) => strutDecorations(state.doc),
          apply: (tr, set, _old, newState) => (tr.docChanged ? strutDecorations(newState.doc) : set),
        },
        props: {
          decorations: (state) => strutKey.getState(state),
        },
      }),
      new Plugin({
        key: idKey,
        // Enter copies attrs and paste can carry data-id, so fix duplicates and gaps after every edit.
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          return idFixTransaction(newState);
        },
        view(view: EditorView) {
          queueMicrotask(() => {
            if (view.isDestroyed) return;
            const tr = idFixTransaction(view.state);
            if (tr) view.dispatch(tr);
          });
          return {};
        },
      }),
    ];
  },
});

export function strutDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  const strut = (pos: number, node: PMNode, pt: number) => {
    if (pt !== DEFAULT_FONT_SIZE_PT) decos.push(Decoration.node(pos, pos + node.nodeSize, { style: `font-size: ${pt}pt` }));
  };
  doc.descendants((node, pos) => {
    if (node.type.name === "paragraph") {
      strut(pos, node, paragraphStrutPt(node.toJSON().content));
      return false;
    }
    if (node.type.name === "listItem" && node.firstChild?.type.name === "paragraph") {
      strut(pos, node, paragraphStrutPt(node.firstChild.toJSON().content));
    }
    return true;
  });
  return DecorationSet.create(doc, decos);
}

const isList = (node: PMNode): boolean => node.type.name === "bulletList" || node.type.name === "orderedList";

/**
 * Inline padding on the lists that set indentPt, so the items' text starts that far from the content's left edge. A
 * nested list's padding is measured from its parent's text, so the nesting is subtracted: the editor's CSS padding
 * of the other lists then adds up to the same place. `parentPt` is where the enclosing list's text starts.
 */
export function listIndentDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  const walk = (list: PMNode, pos: number, parentPt: number) => {
    const own = list.attrs.indentPt;
    const custom = typeof own === "number" && Number.isFinite(own);
    const pt = custom ? clampIndentPt(own) : parentPt + EDITOR_LIST_STEP_PT;
    if (custom) decos.push(Decoration.node(pos, pos + list.nodeSize, { style: `padding-left: ${Math.max(0, pt - parentPt)}pt` }));
    list.forEach((item, itemOffset) => {
      const itemPos = pos + 1 + itemOffset;
      item.forEach((child, childOffset) => {
        if (isList(child)) walk(child, itemPos + 1 + childOffset, pt);
      });
    });
  };
  doc.forEach((node, offset) => {
    if (isList(node)) walk(node, offset, 0);
  });
  return DecorationSet.create(doc, decos);
}

/**
 * The list attributes the editor adds to the schema: indentPt (see ListAttrs). It is drawn by listIndentDecorations,
 * not as an HTML attribute, so copying the list does not carry the indent. The numbering type is TipTap's own `type`
 * attribute on ol; the CSS for it is in globals.css (.doc-content ol[type]).
 */
const DocListIndent = Extension.create({
  name: "docListIndent",

  addGlobalAttributes() {
    return [
      {
        types: ["bulletList", "orderedList"],
        attributes: {
          indentPt: {
            // undefined, not null: an unset indent is left out of the JSON, as the other list attrs are.
            default: undefined,
            parseHTML: () => null,
            renderHTML: () => ({}),
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: listIndentKey,
        state: {
          init: (_config, state) => listIndentDecorations(state.doc),
          apply: (tr, set, _old, newState) => (tr.docChanged ? listIndentDecorations(newState.doc) : set),
        },
        props: {
          decorations: (state) => listIndentKey.getState(state),
        },
      }),
    ];
  },
});

function setParagraphAttrs(attrs: Record<string, unknown>): Command {
  return ({ tr }) => {
    const { from, to } = tr.selection;
    tr.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name === "paragraph") tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
      return true;
    });
    return true;
  };
}

function insertHorizontalLineAtCursor(): Command {
  return ({ tr, dispatch }) => {
    const { selection } = tr;
    const $from =
      selection instanceof NodeSelection && selection.node.type.name === "listItem"
        ? tr.doc.resolve(selection.from + 2)
        : selection.$from;
    const paragraph = tr.doc.type.schema.nodes.paragraph;
    const line = paragraph.create({ borderBottom: true });
    const blank = paragraph.create();
    const split = $from.depth < 1 ? atPosition(selection.to, line, blank) : lineSplit($from, line, blank);
    if (dispatch) {
      tr.replaceWith(split.from, split.to, Fragment.from(split.pieces));
      tr.setSelection(TextSelection.create(tr.doc, split.from + split.caretOffset));
      tr.scrollIntoView();
    }
    return true;
  };
}

function atPosition(at: number, line: PMNode, blank: PMNode): LineSplit {
  return { from: at, to: at, pieces: [line, blank], caretOffset: line.nodeSize + 1 };
}

function lineSplit($from: ResolvedPos, line: PMNode, blank: PMNode): LineSplit {
  const item = innermostItemDepth($from);
  if (item && $from.index(item) > 0) return atPosition($from.after(item + 1), line, blank);
  const parentDepth = nestedItemParentDepth($from, item);
  return parentDepth ? splitNestedItem($from, parentDepth, line, blank) : splitTopLevel($from, line, blank);
}

function innermostItemDepth($from: ResolvedPos): number {
  for (let d = $from.depth; d >= 1; d--) {
    if ($from.node(d).type.name === "listItem") return d;
  }
  return 0;
}

function nestedItemParentDepth($from: ResolvedPos, item: number): number {
  return item >= 3 && $from.node(item - 2).type.name === "listItem" ? item - 2 : 0;
}

type LineSplit = { from: number; to: number; pieces: PMNode[]; caretOffset: number };

function splitTopLevel($from: ResolvedPos, line: PMNode, blank: PMNode): LineSplit {
  const top = $from.node(1);
  const from = $from.before(1);
  const to = $from.after(1);
  let pieces: PMNode[] = [top, line, blank];
  if (isList(top) && $from.depth >= 2) {
    const split = $from.index(1) + 1;
    const kept: PMNode[] = [];
    const moved: PMNode[] = [];
    top.forEach((item, _offset, i) => (i < split ? kept : moved).push(item));
    pieces = [top.copy(Fragment.from(kept)), line, blank];
    if (moved.length) {
      const attrs = top.type.name === "orderedList" ? { ...top.attrs, start: (top.attrs.start ?? 1) + split } : top.attrs;
      pieces.push(top.type.create(attrs, Fragment.from(moved)));
    }
  }
  return { from, to, pieces, caretOffset: pieces[0].nodeSize + line.nodeSize + 1 };
}

function splitNestedItem($from: ResolvedPos, parentDepth: number, line: PMNode, blank: PMNode): LineSplit {
  const parent = $from.node(parentDepth);
  const listIndex = $from.index(parentDepth);
  const list = parent.child(listIndex);
  const itemIndex = $from.index(parentDepth + 1);
  const kept: PMNode[] = [];
  const moved: PMNode[] = [];
  list.forEach((item, _offset, i) => (i <= itemIndex ? kept : moved).push(item));
  const before: PMNode[] = [];
  const after: PMNode[] = [];
  parent.forEach((child, _offset, i) => {
    if (i < listIndex) before.push(child);
    else if (i > listIndex) after.push(child);
  });
  const keptList = list.copy(Fragment.from(kept));
  const head = [...before, keptList];
  const tail: PMNode[] = [];
  if (moved.length) {
    const attrs = list.type.name === "orderedList" ? { ...list.attrs, start: (list.attrs.start ?? 1) + kept.length } : list.attrs;
    tail.push(list.type.create(attrs, Fragment.from(moved)));
  }
  tail.push(...after);
  const item = parent.type.create(parent.attrs, Fragment.from([...head, line, blank, ...tail]));
  const headSize = head.reduce((size, node) => size + node.nodeSize, 0);
  return {
    from: $from.before(parentDepth),
    to: $from.after(parentDepth),
    pieces: [item],
    caretOffset: 1 + headSize + line.nodeSize + 1,
  };
}

function toggleParagraphBorder(): Command {
  return (props) => {
    const { from, to } = props.tr.selection;
    let any = false;
    let all = true;
    props.tr.doc.nodesBetween(from, to, (node) => {
      if (node.type.name === "paragraph") {
        any = true;
        if (!node.attrs.borderBottom) all = false;
      }
      return true;
    });
    return setParagraphAttrs({ borderBottom: any && all ? null : true })(props);
  };
}

function numberFrom(value: string | null | undefined): number | null {
  const n = parseFloat(value ?? "");
  return Number.isFinite(n) ? n : null;
}

function ptFromStyle(value: string | null | undefined): number | null {
  const n = numberFrom(value);
  if (n === null) return null;
  return value?.endsWith("px") ? Math.round(n * 0.75 * 10) / 10 : n;
}

function familyFromStyle(value: string | null | undefined): string | null {
  const first = value?.split(",")[0]?.trim().replace(/^["']|["']$/g, "").trim();
  return first || null;
}

const DocFontFamily = Extension.create({
  name: "docFontFamily",

  addGlobalAttributes() {
    return [
      {
        types: ["textStyle"],
        attributes: {
          fontFamily: {
            default: null,
            parseHTML: (element: HTMLElement) => familyFromStyle(element.style.fontFamily),
            renderHTML: (attrs: { fontFamily?: string | null }) =>
              attrs.fontFamily ? { style: `font-family: ${cssFontStack(attrs.fontFamily)}` } : {},
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setFontFamily: (family) => ({ chain }) => chain().setMark("textStyle", { fontFamily: family }).run(),
      unsetFontFamily: () => ({ chain }) =>
        chain().setMark("textStyle", { fontFamily: null }).removeEmptyTextStyle().run(),
    };
  },
});

const MIN_TAB_PX = 8;

/**
 * The width (in the page's own, unscaled px) a tab needs so what follows it ends at the content's right edge.
 * `scale` is how much the page is zoomed on screen: getBoundingClientRect reports scaled sizes under a CSS
 * transform (ZoomFrame), while an inline width is in unscaled px, so every measured distance is divided by it.
 * A right part that does not fit on the line (`wraps`) leaves the tab at its minimum.
 */
export function tabWidth(m: { contentRight: number; tabLeft: number; afterWidth: number; scale: number; wraps: boolean }): number {
  if (m.wraps) return MIN_TAB_PX;
  const free = (m.contentRight - m.tabLeft - m.afterWidth) / (m.scale > 0 ? m.scale : 1);
  // Rounded down with 1px to spare: a width a fraction too wide would wrap the right part onto its own line.
  return Math.max(MIN_TAB_PX, Math.floor(free) - 1);
}

function lineBoxOf(paragraph: HTMLElement): { lineBlock: HTMLElement; lineBox: DOMRect; scale: number } {
  // A paragraph inside a list item is inline: its box is its text, so the line's edge is the item's.
  const lineStyle = getComputedStyle(paragraph);
  const lineBlock = lineStyle.display === "inline" && paragraph.parentElement ? paragraph.parentElement : paragraph;
  const lineBox = lineBlock.getBoundingClientRect();
  const scale = lineBlock.offsetWidth > 0 ? lineBox.width / lineBlock.offsetWidth : 1;
  return { lineBlock, lineBox, scale };
}

/**
 * A paragraph with tab stops: each tab is sized by the stops (tabGapsPxFor) from the widths of the text between the
 * tabs, measured in unscaled px. The stops are measured from where the paragraph's text starts, as the other renderers do.
 */
function layoutStopTabs(paragraph: HTMLElement, tabs: HTMLElement[], stops: TabStop[]): void {
  const { scale } = lineBoxOf(paragraph);
  const ends: (HTMLElement | null)[] = [...tabs, null];
  const widths = ends.map((end, i) => {
    const range = document.createRange();
    if (i === 0) range.setStart(paragraph, 0);
    else range.setStartAfter(tabs[i - 1]);
    if (end) range.setEndBefore(end);
    else range.setEnd(paragraph, paragraph.childNodes.length);
    return range.getBoundingClientRect().width / scale;
  });
  tabGapsPxFor(widths, stops).forEach((w, i) => {
    tabs[i].style.width = `${w}px`;
  });
}

/**
 * A paragraph without tab stops: its LAST tab right-aligns what follows, and an earlier tab (Tab pressed at the start
 * of a line, or twice) is an ordinary indent to the next 0.5in stop, as in Docs.
 */
function layoutRightTab(paragraph: HTMLElement, tabs: HTMLElement[]): void {
  const tab = tabs[tabs.length - 1];
  const { lineBlock, lineBox, scale } = lineBoxOf(paragraph);
  const contentLeft = lineBox.left + parseFloat(getComputedStyle(lineBlock).paddingLeft || "0") * scale;
  for (const t of tabs) {
    if (t === tab) break;
    t.style.width = `${tabGapPx((t.getBoundingClientRect().left - contentLeft) / scale)}px`;
  }
  const contentRight = lineBox.right - parseFloat(getComputedStyle(lineBlock).paddingRight || "0") * scale;
  const tabLeft = tab.getBoundingClientRect().left;

  const after = document.createRange();
  after.setStartAfter(tab);
  after.setEnd(paragraph, paragraph.childNodes.length);
  const rects = Array.from(after.getClientRects()).filter((r) => r.width > 0);
  // A styled run reports both its element box and its text box on the same line, so count lines, not rects.
  const wraps = new Set(rects.map((r) => Math.round(r.top / scale))).size > 1;
  const afterWidth = rects.length ? after.getBoundingClientRect().width : 0;
  tab.style.width = `${tabWidth({ contentRight, tabLeft, afterWidth, scale, wraps })}px`;
}

function layoutTabs(root: HTMLElement): void {
  const paragraphs = new Set<HTMLElement>();
  for (const tab of Array.from(root.querySelectorAll<HTMLElement>("span.doc-tab"))) {
    const paragraph = tab.closest("p");
    if (paragraph) paragraphs.add(paragraph);
  }
  for (const paragraph of paragraphs) {
    const tabs = Array.from(paragraph.querySelectorAll<HTMLElement>("span.doc-tab"));
    for (const t of tabs) {
      t.style.display = "inline-block";
      t.style.width = "0px";
    }
    const stops = parseTabStops(paragraph.getAttribute("data-tabs"));
    if (stops) layoutStopTabs(paragraph, tabs, stops);
    else layoutRightTab(paragraph, tabs);
  }
}

export const Tab = Node.create({
  name: "tab",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  // Above the list item keymap, so Tab in a list sinks the item instead of inserting a tab.
  priority: 1000,

  parseHTML() {
    return [{ tag: "span[data-tab]" }];
  },

  renderHTML() {
    return ["span", { class: "doc-tab", "data-tab": "", contenteditable: "false" }];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        if (this.editor.isActive("listItem")) {
          this.editor.commands.sinkListItem("listItem");
        } else {
          this.editor.commands.insertContent({ type: this.name });
        }
        return true;
      },
      "Shift-Tab": () => {
        if (this.editor.isActive("listItem")) this.editor.commands.liftListItem("listItem");
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("docTabLayout"),
        view(view: EditorView) {
          if (typeof window === "undefined") return {};
          const relayout = () => layoutTabs(view.dom as HTMLElement);
          relayout();
          // The text's width changes without any edit when the window or page is resized, the margins change
          // (the editor's own size changes), or a font finishes loading (bold and italic faces load when first
          // used, after the first layout). Zoom needs nothing: widths are kept in the page's unscaled px.
          window.addEventListener("resize", relayout);
          const fonts = document.fonts;
          fonts?.addEventListener?.("loadingdone", relayout);
          void fonts?.ready.then(relayout);
          const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(relayout);
          observer?.observe(view.dom);
          return {
            update: relayout,
            destroy: () => {
              window.removeEventListener("resize", relayout);
              fonts?.removeEventListener?.("loadingdone", relayout);
              observer?.disconnect();
            },
          };
        },
      }),
    ];
  },
});

/**
 * What typed or pasted text links: an address with a scheme (http, https, mailto), a www. host, or an email. A bare
 * domain ("example.com") stays text, since ordinary words such as "Node.js" look like one.
 */
export function isLinkable(text: string): boolean {
  return /^(?:https?:\/\/|www\.|mailto:)/i.test(text) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
}

export function linkTargetOf(text: string): string | null {
  if (!isLinkable(text)) return null;
  return normalizeHref(/^[^\s:]+@/.test(text) && !/^https?:|^www\./i.test(text) ? `mailto:${text}` : text);
}

const PASTED_LINK = /(?:https?:\/\/|www\.|[^\s@<>"']+@)[^\s<>"']*[^\s<>"'.,;:!?)\]]/gi;

/**
 * The link extension. Its own paste rule builds http:// links for bare www. text; this one builds https:// (see
 * linkTargetOf), and only for linkable text, so the same rule holds for typing, pasting and the link box.
 */
const DocLink = Link.extend({
  addPasteRules() {
    return [
      markPasteRule({
        find: PASTED_LINK,
        type: this.type,
        getAttributes: (match) => {
          const href = linkTargetOf(match[0]);
          return href ? { href } : null;
        },
      }),
    ];
  },
});

export const docExtensions: Extensions = [
  StarterKit.configure({
    heading: false,
    blockquote: false,
    codeBlock: false,
    code: false,
    strike: false,
    // A horizontal line is an empty paragraph with a bottom border (see DocJSON in ./types), not a rule node.
    horizontalRule: false,
    // Off so the JSON is exactly what the user wrote, not an extra empty paragraph at the end.
    trailingNode: false,
    link: false,
  }),
  // A link is a mark with only an href in the JSON (see DocMark). Target and rel are set on render only; the
  // editor's JSON carries their defaults too, which normalizeDoc drops. Only http(s) and mailto are allowed.
  DocLink.configure({
    openOnClick: false,
    autolink: true,
    linkOnPaste: true,
    defaultProtocol: "https",
    protocols: [],
    shouldAutoLink: isLinkable,
    isAllowedUri: (url: string) => normalizeHref(url) !== null,
    HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" },
  }),
  TextStyle,
  FontSize,
  DocFontFamily,
  TextAlign.configure({ types: ["paragraph"] }),
  ParagraphFormat,
  DocListIndent,
  Tab,
];

export const docSchema = getSchema(docExtensions);

export function isValidDoc(json: unknown): boolean {
  try {
    const node = docSchema.nodeFromJSON(json);
    node.check();
    return node.type.name === "doc";
  } catch {
    return false;
  }
}

export function docFromJSON(json: DocJSON): PMNode {
  const node = docSchema.nodeFromJSON(json);
  node.check();
  return node;
}
