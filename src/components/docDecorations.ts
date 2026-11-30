import type { BulletFeedback, Rating } from "@/lib/analysis";
import { PLACEHOLDER_RE } from "@/lib/facts";
import type { PendingSuggestion } from "@/lib/tutor/docBridge";

/**
 * What the AI said about one paragraph, as the UI shows it: the rating colours and the view of the feedback
 * for the paragraph's current text. The ProseMirror decorations that draw it live in ./aiHighlights.ts.
 * Pure: runs in Node.
 */

/** Rating colours. Tints are the rating colour at 12% alpha, so they read on the white page in light and dark mode. */
export const RATING: Record<Rating, { label: string; tint: string; text: string; light: string }> = {
  strong: { label: "Strong", tint: "bg-[#1f8a4c1f]", text: "text-[#5fd08a]", light: "text-[#188038]" },
  ok: { label: "Okay", tint: "bg-[#c98a121f]", text: "text-[#f0b84a]", light: "text-[#b06000]" },
  weak: { label: "Weak", tint: "bg-[#c530301f]", text: "text-[#ff8a8a]", light: "text-[#d93025]" },
};

/**
 * The master page's discussing marker: the neutral accent outline (the job page's `doc-focus` style, in the accent
 * colour) on the bullet or entry the tutor is talking about. Only the master draws it; never printed.
 */
export const DISCUSSING_CLASS = "doc-discussing doc-focus";

export type BulletInfo = {
  view?: BulletFeedback;            // feedback?.[bid]
  fb: BulletFeedback | null;        // view when view.state === "current", else null
  original?: string;                // baseline?.get(bid)
  isNew: boolean;                   // !!baseline && original === undefined
  changed: boolean;                 // !!baseline && original !== undefined && original !== text
  suggestion: string;               // fb?.suggestion ?? ""
  why: string;                      // fb?.why ?? "" (shown with the suggestion only)
  placeholders: { text: string; start: number }[]; // PLACEHOLDER_RE matches in text (start = char index)
};

/** The inputs bulletInfo reads: the AI feedback and the master text by paragraph id. */
export type BulletSources = {
  feedback?: Record<string, BulletFeedback>;
  baseline?: Map<string, string> | null;
};

export function bulletInfo(bid: string, text: string, opts: BulletSources): BulletInfo {
  const view = opts.feedback?.[bid];
  const fb = view?.state === "current" ? view : null;
  const original = opts.baseline?.get(bid);
  const isNew = !!opts.baseline && original === undefined;
  const changed = !!opts.baseline && original !== undefined && original !== text;
  const suggestion = fb?.suggestion ?? "";
  const why = fb?.why ?? "";
  const placeholders = [...text.matchAll(PLACEHOLDER_RE)].map((m) => ({ text: m[0], start: m.index! }));
  return { view, fb, original, isNew, changed, suggestion, why, placeholders };
}

/**
 * The card's view of a pending suggestion on the master page: its text and why, with Accept and Reject. Only the
 * suggestion counts; no rating (there is none on the master). `isNew` makes the card show for the bullet: the master
 * never shows the job page's "added in this copy" line (showChanges is off there).
 */
export function pendingInfo(info: BulletInfo, pending: PendingSuggestion | undefined): BulletInfo {
  if (!pending) return info;
  return { ...info, isNew: true, suggestion: pending.text, why: pending.why };
}
