/**
 * The source pill on an edit card (pure, so it is tested without React). See components/tutor/EditCard.tsx.
 */

/** What the student's source facts are, as the thread knows them (from the saved-fact actions). */
export type FactInfo = { text: string; source?: string; created_at?: string };

/** How much of a fact's text the source pill shows; the full text is in its title attribute. */
export const PILL_TEXT_CHARS = 40;

const dateLabel = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;

/**
 * The source pill for one fact: "From what you said · Nov 20: “first ~40 chars…”". The text is what tells two facts
 * from the same day apart. Whitespace is collapsed; an ellipsis marks a cut.
 */
export function factPillLabel(fact: FactInfo | undefined): string {
  const from = fact?.source === "resume" ? "From your resume" : "From what you said";
  const date = dateLabel(fact?.created_at);
  const head = date ? `${from} · ${date}` : from;
  const text = (fact?.text ?? "").replace(/\s+/g, " ").trim();
  if (!text) return head;
  const short = text.length > PILL_TEXT_CHARS ? `${text.slice(0, PILL_TEXT_CHARS).trimEnd()}…` : text;
  return `${head}: “${short}”`;
}
