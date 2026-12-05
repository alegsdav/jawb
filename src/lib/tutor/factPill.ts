export type FactInfo = { text: string; source?: string; source_label?: string | null; created_at?: string };

export const PILL_TEXT_CHARS = 40;

const dateLabel = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;

function sourceLabel(fact: FactInfo | undefined): string {
  if (fact?.source === "resume") return "From your resume";
  if (fact?.source === "material") return fact.source_label ? `From ${fact.source_label}` : "From a document";
  return "From what you said";
}

export function factPillLabel(fact: FactInfo | undefined): string {
  const from = sourceLabel(fact);
  const date = dateLabel(fact?.created_at);
  const head = date ? `${from} · ${date}` : from;
  const text = (fact?.text ?? "").replace(/\s+/g, " ").trim();
  if (!text) return head;
  const short = text.length > PILL_TEXT_CHARS ? `${text.slice(0, PILL_TEXT_CHARS).trimEnd()}…` : text;
  return `${head}: “${short}”`;
}
