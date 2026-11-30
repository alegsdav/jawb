"use client";

import { useState } from "react";
import { uniqueSources, type ProposeEdit } from "@/lib/tutor/actions";
import type { DocBridge } from "./contracts";

/** What the student's source facts are, as the thread knows them (from the saved-fact actions). */
export type FactInfo = { text: string; source?: string; created_at?: string };

const dateLabel = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;

/**
 * A suggested edit: before (struck through) and after, why it is stronger, the sources it rests on, and Apply.
 * Apply puts the rewrite into the document as a pending suggestion; nothing changes the resume without the student's
 * accept in the document.
 */
export function EditCard({ edit, bridge, facts }: { edit: ProposeEdit; bridge: DocBridge; facts: Map<string, FactInfo> }) {
  const [state, setState] = useState<"open" | "applied" | "dismissed">("open");
  const [error, setError] = useState<string | null>(null);
  const before = edit.before ?? (edit.bullet_id ? bridge.bulletText(edit.bullet_id) : null);

  const apply = () => {
    const result = bridge.applyEdit(edit, { source: "edit" });
    if (result.ok) {
      setError(null);
      setState("applied");
    } else {
      setError(result.error);
    }
  };

  if (state === "dismissed") {
    return <p className="text-xs text-muted">Suggestion not applied.</p>;
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-3 shadow-sm">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Suggested edit</p>
      <div className="mt-2 space-y-2 text-sm leading-relaxed">
        {before ? <p className="text-muted line-through decoration-muted/60">{before}</p> : null}
        <p className="text-fg">{edit.after}</p>
      </div>
      <div className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-sm">
        <span className="font-medium text-fg">Why it&apos;s stronger: </span>
        <span className="text-muted">{edit.why}</span>
      </div>
      {edit.sources.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Sources">
          {uniqueSources(edit.sources).map((s) => {
            if (s.kind === "posting") {
              return (
                <li key="posting" className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-muted">
                  Job posting
                </li>
              );
            }
            const fact = facts.get(s.fact_id);
            const from = fact?.source === "resume" ? "From your resume" : "From what you said";
            const date = dateLabel(fact?.created_at);
            return (
              <li key={s.fact_id} className="rounded-full bg-accent-soft px-2.5 py-1 text-xs text-accent">
                {date ? `${from} · ${date}` : from}
              </li>
            );
          })}
        </ul>
      ) : null}
      {state === "applied" ? (
        <p className="mt-3 flex items-start gap-2 text-xs text-muted">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-px h-3.5 w-3.5 shrink-0 text-good" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          Added to your resume as a suggestion — accept or reject it there.
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={apply} className="min-h-10 rounded-lg bg-accent px-3.5 text-sm font-medium text-white hover:bg-accent-hover">
            Apply to resume
          </button>
          <button type="button" onClick={() => setState("dismissed")} className="min-h-10 px-3 text-sm text-muted hover:text-fg">
            Not now
          </button>
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
