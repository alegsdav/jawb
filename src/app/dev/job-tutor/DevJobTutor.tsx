"use client";

import { useMemo, useRef, useState } from "react";
import { TutorPane } from "@/components/tutor/TutorPane";
import type { DocBridge, TutorTab } from "@/components/tutor/contracts";
import type { JobOnlyTutorAction, ProposeEdit, TutorActionResult } from "@/lib/tutor/actions";
import { applyJobAction, JobOpError, jobActionNote } from "@/lib/tutor/jobOps";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import type { TutorMessage, TutorScope } from "@/lib/tutor/types";
import type { StoredMessage } from "@/lib/tutor/useTutor";
import { bulletTextMap } from "@/lib/resume";
import type { Resume } from "@/lib/types";

const BULLETS = new Map(
  FIXTURE_MASTER.sections.flatMap((s) => s.items).flatMap((item) => item.bullets).map((b) => [b.id, b.text] as const),
);

const SCOPE: TutorScope = { kind: "job", job_id: "00000000-0000-4000-8000-000000000001" };
const PLAN = { red: 2, missingMust: 1 };

const OPENER: TutorMessage = {
  id: "job-opener",
  role: "assistant",
  content: "Here's how to fit this to Lumen: 2 bullets to strengthen and 1 must-have to cover. Where do you want to start?",
  actions: [
    {
      id: "job-opener:0",
      action: {
        type: "ask_question",
        question: "Pick a place to start.",
        chips: ["Fix the red ones", "Cover a missing must-have", "Fit to one page"],
      },
    },
  ],
  created_at: "2026-12-04T09:00:00.000Z",
};

const USER: TutorMessage = {
  id: "job-user",
  role: "user",
  content: "Fix the red ones",
  actions: [],
  created_at: "2026-12-04T09:01:00.000Z",
};

const SWAP_ACTION: JobOnlyTutorAction = {
  type: "swap_bullet",
  bullet_id: "bulletl2",
  text: "Cut nightly ETL runtime 40% by moving a pandas join into SQL",
  fact_ids: [],
  why: "Names the outcome the Lumen posting asks for.",
  requirement_ids: ["r1"],
};

const SWAP: TutorActionResult = { id: "job-reply:0", action: SWAP_ACTION };

const SKILL: TutorActionResult = {
  id: "job-reply:1",
  action: { type: "add_skill", text: "SQL", fact_ids: [], requirement_ids: ["r2"] },
};

const REPLY: TutorMessage = {
  id: "job-reply",
  role: "assistant",
  content: "Start with the weakest bullet. I've swapped in the stronger one, and SQL is backed by your ETL work.",
  actions: [SWAP, SKILL],
  created_at: "2026-12-04T09:01:30.000Z",
};

const MESSAGES: StoredMessage[] = [OPENER, USER, REPLY];

export function DevJobTutor() {
  const [tab, setTab] = useState<TutorTab>("tutor");
  const [focus, setFocus] = useState<string>("none");
  const [applied, setApplied] = useState<string>("nothing yet");
  const [copy, setCopy] = useState<Resume>(FIXTURE_MASTER);
  const copyRef = useRef<Resume>(FIXTURE_MASTER);
  const [swapNote, setSwapNote] = useState<string>("");
  const [undo, setUndo] = useState<(() => void) | null>(null);

  const bridge = useMemo<DocBridge>(
    () => ({
      selection: { bullet_id: "bulletl2" },
      bulletText: (id) => BULLETS.get(id) ?? null,
      applyEdit: (edit: ProposeEdit, opts) => {
        setApplied(`${opts.source}: ${edit.after}`);
        return { ok: true };
      },
      focus: (target) => setFocus(target ? JSON.stringify(target) : "none"),
      pageCount: 2,
      applyStructural: () => ({ ok: false, error: "not implemented" }),
      applyJob: (action) => {
        const before = copyRef.current;
        try {
          const res = applyJobAction(before, action);
          copyRef.current = res.resume;
          setCopy(res.resume);
          return {
            ok: true,
            note: jobActionNote(action, before),
            undo: () => {
              copyRef.current = before;
              setCopy(before);
            },
          };
        } catch (e) {
          return { ok: false, error: e instanceof JobOpError ? e.message : "That edit doesn't fit this copy." };
        }
      },
      setLineText: () => false,
      onResumeIds: () => new Set<string>(),
    }),
    [],
  );

  const applySwap = () => {
    const out = bridge.applyJob?.(SWAP_ACTION, { auto: true });
    if (!out) return;
    if (out.ok) {
      setSwapNote(out.note);
      setUndo(() => out.undo ?? null);
    } else {
      setSwapNote(out.error);
      setUndo(null);
    }
  };

  const undoSwap = () => {
    undo?.();
    setUndo(null);
    setSwapNote("Undone.");
  };

  return (
    <div className="mx-auto max-w-md space-y-2">
      <p className="text-xs text-muted">Job tutor pane preview: fixtures, no network. Edits and examples only log below.</p>
      <div className="flex h-[760px] flex-col overflow-hidden rounded-xl border border-border shadow-sm">
        <TutorPane bridge={bridge} tab={tab} onTab={setTab} offline={{ messages: MESSAGES }} scope={SCOPE} jobPlan={PLAN} />
      </div>
      <p className="text-xs text-muted">
        Focus: <code>{focus}</code> · Last applied: <code>{applied}</code>
      </p>
      <div className="flex items-center gap-2 text-xs">
        <button type="button" onClick={applySwap} className="rounded-md border border-border px-2 py-1">
          Apply the swap
        </button>
        {undo && (
          <button type="button" onClick={undoSwap} className="rounded-md border border-border px-2 py-1">
            Undo
          </button>
        )}
        {swapNote && <span className="text-muted">{swapNote}</span>}
      </div>
      <ul className="text-xs">
        {Array.from(bulletTextMap(copy), ([id, text]) => (
          <li key={id}>{text}</li>
        ))}
      </ul>
    </div>
  );
}
