export type FactInfo = { text: string; source?: string; created_at?: string };

export const PILL_TEXT_CHARS = 40;

const dateLabel = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;

export function factPillLabel(fact: FactInfo | undefined): string {
  const from = fact?.source === "resume" ? "From your resume" : "From what you said";
  const date = dateLabel(fact?.created_at);
  const head = date ? `${from} · ${date}` : from;
  const text = (fact?.text ?? "").replace(/\s+/g, " ").trim();
  if (!text) return head;
  const short = text.length > PILL_TEXT_CHARS ? `${text.slice(0, PILL_TEXT_CHARS).trimEnd()}…` : text;
  return `${head}: “${short}”`;
}
