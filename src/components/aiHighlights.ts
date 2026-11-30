import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { BulletFeedback } from "@/lib/analysis";
import type { DocJSON } from "@/lib/doc/types";
import { flattenDoc } from "@/lib/doc/model";
import { outlineGroups } from "@/lib/doc/outline";
import type { PendingMap, PendingNewMap, PendingSuggestion } from "@/lib/tutor/docBridge";
import { DISCUSSING_CLASS, RATING, bulletInfo } from "./docDecorations";

/**
 * The AI's highlights drawn over the resume document, as ProseMirror decorations (never document data):
 * the rating tint for each rated paragraph, the [placeholder] marks and the accent outline around the paragraph
 * the coaching panel is on. (Bullets that differ from the master are not marked here: selecting one offers
 * "Revert to master" in its card.)
 *
 * Master only: the discussing marker; a pending rewrite shown inline (old text struck, the new text after it, in the
 * accent colour); a pending new bullet shown as a row at the end of its entry. Pending suggestions are not in the
 * document, so they are never saved.
 */

/** Accept or reject a pending new bullet (by entry id). The page's handlers; called from the rows in the document. */
export type PendingActions = { accept(entryId: string): void; reject(entryId: string): void };

export type HighlightOptions = {
  feedback?: Record<string, BulletFeedback>;   // keyed by paragraph id (= derived bullet id)
  showHighlights: boolean;
  baseline?: Map<string, string> | null;        // paragraph id → text in the master at copy time
  /** Whether "Revert to master" is offered for bullets that differ from the master. Draws nothing itself. */
  showChanges: boolean;
  quiet: boolean;                               // after Applied: no placeholder tint
  /** The paragraph the coaching panel is on: drawn with an accent outline (class doc-focus). Not document data. */
  focusId?: string | null;
  /**
   * "master": no rating tints; the focused paragraph is the tutor's discussing marker (DISCUSSING_CLASS). "job"
   * (default): the rating tints and the coaching focus, as before.
   */
  mode?: "master" | "job";
  /** Master: pending rewrites by bullet id, drawn inline (the card holds Accept and Reject). */
  pending?: PendingMap;
  /** Master: pending new bullets by entry id, drawn as a row at the end of the entry. */
  pendingNew?: PendingNewMap;
  /** Master: the handlers for the new-bullet rows. Not compared (they always call the page's current ones). */
  pendingActions?: PendingActions;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    aiHighlights: {
      /** Replaces the highlight options and redraws the decorations. Not an undoable edit. */
      setHighlightOptions: (opts: HighlightOptions) => ReturnType;
    };
  }
}

type HighlightState = { opts: HighlightOptions; decorations: DecorationSet };

const NO_HIGHLIGHTS: HighlightOptions = { showHighlights: false, showChanges: false, quiet: false };
const highlightKey = new PluginKey<HighlightState>("aiHighlights");

/** Options that draw the same highlights (the page may pass equal objects that are not the same object). */
export function sameOptions(a: HighlightOptions, b: HighlightOptions): boolean {
  return a.showHighlights === b.showHighlights && a.showChanges === b.showChanges && a.quiet === b.quiet
    && (a.focusId ?? null) === (b.focusId ?? null)
    && (a.mode ?? "job") === (b.mode ?? "job")
    && JSON.stringify(a.pending ?? null) === JSON.stringify(b.pending ?? null)
    && JSON.stringify(a.pendingNew ?? null) === JSON.stringify(b.pendingNew ?? null)
    && JSON.stringify(a.feedback ?? null) === JSON.stringify(b.feedback ?? null)
    && JSON.stringify([...(a.baseline ?? [])]) === JSON.stringify([...(b.baseline ?? [])]);
}

const LEAF_TEXT: Record<string, string> = { tab: "\t", hardBreak: "\n" };

/** A paragraph's text with the same characters as paragraphText in src/lib/doc/model.ts (tab "\t", break "\n"). */
export function paragraphPlainText(node: PMNode): string {
  return node.textBetween(0, node.content.size, undefined, (leaf) => LEAF_TEXT[leaf.type.name] ?? "");
}

/** The accent colour for pending text (the new wording, the new bullet): the same accent as the discussing marker. */
const PENDING_TEXT_STYLE = "color: var(--accent); text-decoration: underline; text-decoration-color: var(--accent); text-underline-offset: 2px;";
/** The old wording of a pending rewrite: struck through, quiet. */
const STRUCK_STYLE = "text-decoration: line-through; text-decoration-color: var(--muted); color: var(--muted);";

/** An element with text and inline style (for widgets: built when the editor draws them, in the browser only). */
function styledText(tag: "span" | "li" | "div", text: string, style: string): HTMLElement {
  const el = document.createElement(tag);
  el.textContent = text;
  el.setAttribute("style", style);
  return el;
}

/** One of the Accept / Reject buttons of a new-bullet row. Its clicks stay out of the editor. */
function actionButton(label: string, onClick: () => void): HTMLElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.setAttribute(
    "style",
    "font: inherit; font-size: 12px; color: var(--accent); background: none; border: 0; padding: 0 2px; cursor: pointer; text-decoration: underline;",
  );
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return b;
}

/** A pending new bullet as a row: the text in the accent colour, with Accept and Reject. Its why is the tooltip. */
function newBulletRow(tag: "li" | "div", entryId: string, s: PendingSuggestion, actions?: PendingActions): HTMLElement {
  const row = document.createElement(tag);
  row.setAttribute("contenteditable", "false");
  row.setAttribute("data-pending-new", entryId);
  row.title = s.why;
  row.append(styledText("span", s.text, PENDING_TEXT_STYLE), " ");
  row.append(actionButton("Accept", () => actions?.accept(entryId)), " ", actionButton("Reject", () => actions?.reject(entryId)));
  return row;
}

/** The decorations for one paragraph; `pos` is its position in the document. */
function paragraphDecorations(node: PMNode, pos: number, opts: HighlightOptions): Decoration[] {
  const out: Decoration[] = [];
  const from = pos + 1;
  const to = from + node.content.size;
  const id = (node.attrs.id as string | null) ?? "";
  const text = paragraphPlainText(node);
  const info = bulletInfo(id, text, opts);
  const master = opts.mode === "master";

  if (opts.focusId && id === opts.focusId) {
    out.push(Decoration.node(pos, pos + node.nodeSize, { class: master ? DISCUSSING_CLASS : "doc-focus" }));
  }

  // A pending rewrite (master): the old wording struck, the new wording after it.
  const rewrite = master ? opts.pending?.[id] : undefined;
  if (rewrite) {
    if (from < to) out.push(Decoration.inline(from, to, { style: STRUCK_STYLE }));
    out.push(
      Decoration.widget(to, () => styledText("span", rewrite.text, PENDING_TEXT_STYLE), {
        side: 1,
        key: `pending:${id}:${rewrite.text}`,
      }),
    );
  }

  // Placeholders win over the rating tint: they must be impossible to miss before applying.
  const placeholder = !opts.quiet && info.placeholders.length > 0;
  if (placeholder) {
    out.push(Decoration.node(pos, pos + node.nodeSize, { class: "bg-[#fff6d6]" }));
    for (const p of info.placeholders) {
      out.push(Decoration.inline(from + p.start, from + p.start + p.text.length, { class: "doc-ph" }));
    }
  } else if (!master && opts.showHighlights && info.fb && from < to) {
    out.push(Decoration.inline(from, to, { class: RATING[info.fb.rating].tint }));
  }

  return out;
}

/**
 * The rows of pending new bullets: each at the end of its entry's list (after the entry's last bullet), or after the
 * entry's title line when it has no bullets. Only the document's positions are read; nothing is written.
 */
function pendingNewDecorations(doc: PMNode, pending: PendingNewMap, actions?: PendingActions): Decoration[] {
  const entryIds = Object.keys(pending);
  if (!entryIds.length) return [];
  const json = doc.toJSON() as DocJSON;
  const groups = outlineGroups(json);
  const flat = flattenDoc(json);
  const positions = new Map<string, number>();
  doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") return true;
    positions.set(node.attrs.id as string, pos);
    return false;
  });

  const out: Decoration[] = [];
  for (const entryId of entryIds) {
    const ids = new Set(groups.get(entryId) ?? []);
    const members = flat.filter((p) => ids.has(p.id));
    if (!members.length) continue;
    const lastBullet = members.filter((p) => p.listType !== null).pop();
    const anchor = members.filter((p) => p.text.trim()).pop() ?? members[members.length - 1];
    const s = pending[entryId];
    const key = `pending-new:${entryId}:${s.text}`;
    if (lastBullet) {
      const pos = positions.get(lastBullet.id);
      if (pos === undefined) continue;
      // Inside the list, after the last bullet's item.
      const end = doc.resolve(pos).after();
      out.push(Decoration.widget(end, () => newBulletRow("li", entryId, s, actions), { side: -1, key }));
    } else if (anchor) {
      const pos = positions.get(anchor.id);
      if (pos === undefined) continue;
      out.push(Decoration.widget(pos + (doc.nodeAt(pos)?.nodeSize ?? 0), () => newBulletRow("div", entryId, s, actions), { side: -1, key }));
    }
  }
  return out;
}

/** All highlight decorations for `doc`. Pure: no DOM, and the document itself is not changed. */
export function buildHighlights(doc: PMNode, opts: HighlightOptions): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") return true;
    decorations.push(...paragraphDecorations(node, pos, opts));
    return false; // paragraphs hold only inline content
  });
  if (opts.mode === "master") decorations.push(...pendingNewDecorations(doc, opts.pendingNew ?? {}, opts.pendingActions));
  return DecorationSet.create(doc, decorations);
}

function freshState(state: EditorState): HighlightState {
  return { opts: NO_HIGHLIGHTS, decorations: buildHighlights(state.doc, NO_HIGHLIGHTS) };
}

/**
 * The type-in reveal (v2.5 §1.6): after the tutor puts new text in, the inserted paragraphs' words appear one by one,
 * each on a purple highlight that fades ~600 ms after the last word. Purely visual: decorations over text that is
 * already in the document, never a document change. A user edit clears it; so does the page's timer for its duration.
 * Under prefers-reduced-motion the paragraphs get one short purple flash instead.
 */
export type TypeInRequest = {
  /** New per request, so the same paragraphs can be revealed again. */
  n: number;
  /** The inserted paragraphs (ids in the document after the change). */
  ids: string[];
  /** Existing paragraphs to flash once (the text next to removed content). */
  flash?: string[];
};

/** Milliseconds between two words. */
export const TYPE_IN_WORD_MS = 28;
/** How long the highlight takes to fade once the last word is in. */
export const TYPE_IN_FADE_MS = 600;

/** The meta the editor puts on a transaction: a request to reveal, or a clear (the timer, or a user edit). */
export type TypeInMeta = { request: TypeInRequest } | { clear: true };
export const TYPE_IN_KEY = new PluginKey<DecorationSet>("typeIn");

/** Paragraphs of a document by id, with their positions. */
function paragraphsById(doc: PMNode): Map<string, { pos: number; node: PMNode }> {
  const at = new Map<string, { pos: number; node: PMNode }>();
  doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") return true;
    at.set(node.attrs.id as string, { pos, node });
    return false;
  });
  return at;
}

/** The words of the request's paragraphs as text ranges, in document order (ids that are not in the doc are skipped). */
function typeInWords(doc: PMNode, ids: string[]): { from: number; to: number }[] {
  const at = paragraphsById(doc);
  const words: { from: number; to: number }[] = [];
  for (const id of ids) {
    const hit = at.get(id);
    if (!hit) continue;
    hit.node.descendants((child, childPos) => {
      if (!child.isText || !child.text) return true;
      for (const m of child.text.matchAll(/\S+/g)) {
        const from = hit.pos + 1 + childPos + m.index!;
        words.push({ from, to: from + m[0].length });
      }
      return false;
    });
  }
  return words;
}

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** How long the reveal runs for this request in this document; the page clears it after this. */
export function typeInDurationMs(doc: PMNode, req: TypeInRequest): number {
  if (reducedMotion()) return TYPE_IN_FADE_MS;
  return typeInWords(doc, req.ids).length * TYPE_IN_WORD_MS + TYPE_IN_FADE_MS;
}

/** The decorations of one request. Each word is revealed at its own delay; all words share the fade's start. */
export function buildTypeIn(doc: PMNode, req: TypeInRequest): DecorationSet {
  const decos: Decoration[] = [];
  const at = paragraphsById(doc);
  const flash = (id: string) => {
    const hit = at.get(id);
    if (hit) decos.push(Decoration.node(hit.pos, hit.pos + hit.node.nodeSize, { class: "doc-typein-flash" }));
  };
  if (reducedMotion()) {
    req.ids.forEach(flash);
  } else {
    const words = typeInWords(doc, req.ids);
    const fadeAt = words.length * TYPE_IN_WORD_MS;
    words.forEach((w, i) => {
      decos.push(Decoration.inline(w.from, w.to, {
        class: "doc-typein-word",
        style: `animation-delay: ${i * TYPE_IN_WORD_MS}ms, ${fadeAt}ms`,
      }));
    });
  }
  (req.flash ?? []).forEach(flash);
  return DecorationSet.create(doc, decos);
}

/** The reveal's own plugin: a request is drawn on the document it arrives with; any user edit clears it. */
export const typeInPlugin = new Plugin<DecorationSet>({
  key: TYPE_IN_KEY,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, prev, _oldState, next) {
      const meta = tr.getMeta(TYPE_IN_KEY) as TypeInMeta | undefined;
      if (meta) return "request" in meta ? buildTypeIn(next.doc, meta.request) : DecorationSet.empty;
      if (tr.docChanged) return DecorationSet.empty;
      return prev.map(tr.mapping, tr.doc);
    },
  },
  props: {
    decorations: (state) => TYPE_IN_KEY.getState(state),
  },
});

export const AiHighlights = Extension.create({
  name: "aiHighlights",

  addCommands() {
    return {
      setHighlightOptions:
        (opts) =>
        ({ tr, state }) => {
          // Same options: nothing to change (callers should skip the call: TipTap dispatches the transaction anyway).
          const cur = highlightKey.getState(state)?.opts;
          if (cur && sameOptions(cur, opts)) return false;
          tr.setMeta(highlightKey, opts).setMeta("addToHistory", false);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<HighlightState>({
        key: highlightKey,
        state: {
          init: (_config, state) => freshState(state),
          apply(tr, prev, _oldState, next) {
            const opts = tr.getMeta(highlightKey) as HighlightOptions | undefined;
            if (!opts && !tr.docChanged) return prev;
            const current = opts ?? prev.opts;
            return { opts: current, decorations: buildHighlights(next.doc, current) };
          },
        },
        props: {
          decorations: (state) => highlightKey.getState(state)?.decorations,
        },
      }),
      typeInPlugin,
    ];
  },
});
