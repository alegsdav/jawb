"use client";

import { useMemo, useState } from "react";
import { TutorPane } from "@/components/tutor/TutorPane";
import type { DocBridge, TutorTab } from "@/components/tutor/contracts";
import type { ProposeEdit, TutorAction, TutorActionResult } from "@/lib/tutor/actions";
import { FIXTURE_EXPERIENCES, FIXTURE_FACTS, FIXTURE_MASTER, FIXTURE_OPENER, FIXTURE_THREAD } from "@/lib/tutor/fixtures";
import type { StoredMessage } from "@/lib/tutor/useTutor";

const BULLETS = new Map(
  FIXTURE_MASTER.sections.flatMap((s) => s.items).flatMap((item) => item.bullets).map((b) => [b.id, b.text] as const),
);
const BULLET_COUNT = BULLETS.size;
/**
 * The fixture thread as the server stores it: the fact actions carry `applied`, so their chips offer undo for the
 * first 20 seconds, as a live save would. Everything else is a bare action.
 */
const MESSAGES: StoredMessage[] = [FIXTURE_OPENER, ...FIXTURE_THREAD].map((m) => ({
  ...m,
  actions: m.actions.map((a, i): TutorAction | TutorActionResult => {
    const id = `${m.id}:${i}`;
    if (a.type === "save_fact") return { id, action: a, applied: { fact: FIXTURE_FACTS[0] } };
    if (a.type === "update_fact") {
      return { id, action: a, applied: { fact: FIXTURE_FACTS[1], previous_text: "Cut nightly ETL runtime by 35%" } };
    }
    return a;
  }),
}));

/** The tutor pane with fixtures and a fake document, offline. The bridge logs what it is asked to do. */
export function DevTutor() {
  const [tab, setTab] = useState<TutorTab>("tutor");
  const [focus, setFocus] = useState<string>("none");
  const [applied, setApplied] = useState<string>("nothing yet");

  const bridge = useMemo<DocBridge>(
    () => ({
      selection: { bullet_id: "bulletl2" },
      bulletText: (id) => BULLETS.get(id) ?? null,
      applyEdit: (edit: ProposeEdit, opts) => {
        setApplied(`${opts.source}: ${edit.after}`);
        return { ok: true };
      },
      focus: (target) => setFocus(target ? JSON.stringify(target) : "none"),
      pageCount: 1,
    }),
    [],
  );

  return (
    <div className="mx-auto max-w-md space-y-2">
      <p className="text-xs text-muted">Tutor pane preview: fixtures, no network. Edits and examples only log below.</p>
      <div className="flex h-[760px] flex-col overflow-hidden rounded-xl border border-border shadow-sm">
        <TutorPane
          bridge={bridge}
          tab={tab}
          onTab={setTab}
          offline={{ messages: MESSAGES }}
          outline={{ experienceCount: FIXTURE_EXPERIENCES.length, bulletCount: BULLET_COUNT }}
        />
      </div>
      <p className="text-xs text-muted">
        Focus: <code>{focus}</code> · Last applied: <code>{applied}</code>
      </p>
    </div>
  );
}
