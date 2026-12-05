import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStructuralAction, STRUCTURAL_TYPES, type StructuralAction, type TutorAction, type TutorActionResult } from "@/lib/tutor/actions";
import {
  MAX_STRUCTURAL_PER_TURN,
  NOT_ASKED_REASON,
  structuralGate,
  structuralNote,
  structuralRemovals,
  structuralTargets,
  type NoteNames,
} from "@/lib/tutor/guard";
import { tutorResumeText, TUTOR_RULES } from "@/lib/tutor/prompt";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { autoArrivals, FLUSH_TIMEOUT_MS, flushWithTimeout, liveOutcome, structuralLine, takeNewActions, type StructuralOutcome } from "@/lib/tutor/useTutor";
import type { TutorUIMessage } from "@/lib/tutor/api-contract";

const names: NoteNames = {
  entry: (id) => ({ entlumen: "Lumen Analytics", enttrail: "Trailhead" } as Record<string, string>)[id],
  section: (id) => ({ secprojs: "PROJECTS" } as Record<string, string>)[id],
  experience: (id) => ({ "exp-park": "Parking App" } as Record<string, string>)[id],
  bulletEntry: (id) => ({ bulletl2: "Lumen Analytics" } as Record<string, string>)[id],
};

const addEntry: StructuralAction = { type: "add_entry", section_id: "secprojs", experience_id: "exp-park" };
const removeEntry: StructuralAction = { type: "remove_entry", entry_id: "entlumen" };

const result = (id: string, action: StructuralAction | { type: "propose_edit"; [k: string]: unknown }, applied?: TutorActionResult["applied"]) =>
  ({ id, action, applied }) as TutorActionResult;

const uiMessage = (id: string, results: TutorActionResult[]): TutorUIMessage => ({
  id,
  role: "assistant",
  parts: results.map((r) => ({ type: "data-action" as const, id: r.id, data: r })),
});

describe("the structural action types (v2.5 §1.2)", () => {
  it("are the eight edits, and nothing else", () => {
    expect([...STRUCTURAL_TYPES].sort()).toEqual(
      ["add_bullet", "add_entry", "edit_entry", "move_entry", "remove_bullet", "remove_entry", "reorder_bullets", "replace_entry"].sort(),
    );
  });

  it("isStructuralAction is true for them and false for the rest", () => {
    expect(isStructuralAction(addEntry)).toBe(true);
    expect(isStructuralAction({ type: "propose_edit" })).toBe(false);
    expect(isStructuralAction({ type: "show_examples" })).toBe(false);
  });
});

describe("structuralGate (v2.5 §1.5)", () => {
  it("refuses a structural edit when the student did not ask for one, with the reason the model reads", () => {
    const g = structuralGate({ editAsked: false, appliedSoFar: 0 });
    expect(g).toEqual({ ok: false, reason: NOT_ASKED_REASON });
    expect(NOT_ASKED_REASON).toBe("the student didn't ask for an edit — propose it instead (propose_edit) or ask first");
  });

  it("allows up to MAX_STRUCTURAL_PER_TURN applied edits when the student asked", () => {
    expect(MAX_STRUCTURAL_PER_TURN).toBe(3);
    expect(structuralGate({ editAsked: true, appliedSoFar: 0 })).toEqual({ ok: true });
    expect(structuralGate({ editAsked: true, appliedSoFar: 2 })).toEqual({ ok: true });
  });

  it("refuses the fourth with a reason", () => {
    const g = structuralGate({ editAsked: true, appliedSoFar: 3 });
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.reason).toMatch(/at most 3 structural edits per message/);
  });
});

describe("structuralNote (v2.5 §1.4)", () => {
  it("names what changed, in short plain text", () => {
    expect(structuralNote(addEntry, names)).toBe("added Parking App to PROJECTS");
    expect(structuralNote({ type: "replace_entry", entry_id: "enttrail", experience_id: "exp-park" }, names)).toBe("swapped Trailhead → Parking App");
    expect(structuralNote(removeEntry, names)).toBe("removed Lumen Analytics (it stays in About Me)");
    expect(structuralNote({ type: "move_entry", entry_id: "enttrail", direction: "up" }, names)).toBe("moved Trailhead up");
    expect(structuralNote({ type: "add_bullet", entry_id: "entlumen", text: "x" }, names)).toBe("added a bullet to Lumen Analytics");
    expect(structuralNote({ type: "remove_bullet", bullet_id: "bulletl2" }, names)).toBe("removed a bullet from Lumen Analytics");
    expect(structuralNote({ type: "reorder_bullets", entry_id: "entlumen", bullet_ids: ["a", "b"] }, names)).toBe("reordered the bullets in Lumen Analytics");
    expect(structuralNote({ type: "edit_entry", entry_id: "entlumen", dates: "2024" }, names)).toBe("updated the dates of Lumen Analytics");
  });

  it("falls back to plain words when a name is unknown", () => {
    const none: NoteNames = { entry: () => undefined, section: () => undefined, experience: () => undefined, bulletEntry: () => undefined };
    expect(structuralNote(addEntry, none)).toBe("added an experience to the resume");
  });

  it("caps a long note", () => {
    const long: NoteNames = { ...names, experience: () => "x".repeat(400) };
    const note = structuralNote(addEntry, long);
    expect(note.length).toBeLessThanOrEqual(140);
    expect(note.endsWith("…")).toBe(true);
  });
});

describe("structuralTargets and structuralRemovals", () => {
  it("removals are the entry or bullet an action takes off the resume", () => {
    expect(structuralRemovals(removeEntry)).toEqual(["entlumen"]);
    expect(structuralRemovals({ type: "replace_entry", entry_id: "enttrail", experience_id: "exp-park" })).toEqual(["enttrail"]);
    expect(structuralRemovals({ type: "remove_bullet", bullet_id: "bulletl2" })).toEqual(["bulletl2"]);
    expect(structuralRemovals({ type: "move_entry", entry_id: "enttrail", direction: "down" })).toEqual([]);
  });

  it("targets are every id an action names", () => {
    expect(structuralTargets({ type: "add_bullet", entry_id: "entlumen", text: "x", after_bullet_id: "bulletl2" })).toEqual(["entlumen", "bulletl2"]);
    expect(structuralTargets({ type: "reorder_bullets", entry_id: "entlumen", bullet_ids: ["bulletl1", "bulletl2"] })).toEqual([
      "entlumen",
      "bulletl1",
      "bulletl2",
    ]);
    expect(structuralTargets(addEntry)).toEqual([]);
  });
});

describe("the client applies each live auto action once (v2.5 §1.4)", () => {
  it("takeNewActions returns each action once, and marks it seen", () => {
    const seen = new Set<string>(["old:1"]);
    const messages = [uiMessage("m1", [result("old:1", addEntry), result("new:1", addEntry)])];
    const first = takeNewActions(messages, seen);
    expect(first.map((r) => r.id)).toEqual(["new:1"]);
    expect(takeNewActions(messages, seen)).toEqual([]);
    expect(seen.has("new:1")).toBe(true);
  });

  it("autoArrivals keeps only structural actions the server marked auto", () => {
    const fresh = [
      result("a", addEntry, { auto: true, note: "added" }),
      result("b", addEntry, { note: "history-style, no auto flag" }),
      result("c", { type: "propose_edit", bullet_id: "x", after: "y", why: "z", sources: [] }, { auto: true } as never),
      result("d", removeEntry, { auto: true, note: "removed" }),
    ];
    expect(autoArrivals(fresh).map((r) => r.id)).toEqual(["a", "d"]);
  });

  it("autoArrivals also keeps job-only actions the server marked auto", () => {
    const swap = { type: "swap_bullet", bullet_id: "b1", text: "New", fact_ids: [], why: "w" } as never;
    const fresh = [result("j1", swap, { auto: true, note: "Swapped a bullet" }), result("j2", swap)];
    expect(autoArrivals(fresh).map((r) => r.id)).toEqual(["j1"]);
    expect(autoArrivals(fresh, false)).toEqual([]);
  });

  it("a remount that re-reads history does not re-apply: history is seen before it is drawn", () => {
    const seen = new Set<string>();
    const history = [uiMessage("h", [result("hist:1", removeEntry, { auto: true, note: "removed" })])];
    takeNewActions(history, seen);
    expect(autoArrivals(takeNewActions(history, seen))).toEqual([]);
  });
});

describe("flushWithTimeout (v2.5 §1.7)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves at once when the page has no flush", async () => {
    await expect(flushWithTimeout(undefined)).resolves.toBeUndefined();
  });

  it("waits for the flush when it settles in time", async () => {
    const flush = vi.fn(async () => {});
    await flushWithTimeout(flush);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("goes on after the timeout when the flush hangs", async () => {
    const hang = () => new Promise<void>(() => {});
    let done = false;
    void flushWithTimeout(hang).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(FLUSH_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(done).toBe(true);
  });

  it("goes on when the flush fails", async () => {
    await expect(flushWithTimeout(async () => {
      throw new Error("save failed");
    })).resolves.toBeUndefined();
  });
});

describe("structuralLine: the chat row's text (v2.5 §1.4)", () => {
  const applied = { auto: true as const, note: "swapped Trailhead → Parking App" };

  it("uses the page's note when it gave one, else the server's", () => {
    const ok: StructuralOutcome = { ok: true, note: "page note" };
    expect(structuralLine(applied, ok)).toBe("Edited your resume: page note");
    expect(structuralLine(applied)).toBe("Edited your resume: swapped Trailhead → Parking App");
    expect(structuralLine(applied, { ok: true, note: "" })).toBe("Edited your resume: swapped Trailhead → Parking App");
  });

  it("says so when the page refused the edit", () => {
    expect(structuralLine(applied, { ok: false, error: "section is gone" })).toBe("Couldn't edit your resume: section is gone");
  });

  it("is a plain line when there is no note at all", () => {
    expect(structuralLine(undefined)).toBe("Edited your resume.");
  });

  it("names the job's copy instead of the resume when copy is true", () => {
    expect(structuralLine(applied, { ok: true, note: "page note" }, true)).toBe("Edited this copy: page note");
    expect(structuralLine(undefined, undefined, true)).toBe("Edited this copy.");
    expect(structuralLine(applied, { ok: false, error: "section is gone" }, true)).toBe("Couldn't edit this copy: section is gone");
  });
});

describe("liveOutcome: which bridge method applies a live action", () => {
  const swap: TutorAction = { type: "swap_bullet", bullet_id: "b1", text: "New", fact_ids: [], why: "Why.", requirement_ids: [] };
  const okApply = () => ({ ok: true as const, note: "done", undo: () => {} });
  const structuralBridge = { applyStructural: vi.fn(() => ({ ok: true as const, note: "entry" })), applyJob: undefined };

  it("sends a job-only action to applyJob when the bridge has it", () => {
    const applyJob = vi.fn(okApply);
    const out = liveOutcome(swap, { applyStructural: vi.fn(), applyJob });
    expect(applyJob).toHaveBeenCalledWith(swap, { auto: true });
    expect(out).toMatchObject({ ok: true, note: "done" });
  });

  it("does nothing for a job-only action when the bridge has no applyJob", () => {
    expect(liveOutcome(swap, structuralBridge)).toBeNull();
    expect(structuralBridge.applyStructural).not.toHaveBeenCalled();
  });

  it("keeps sending a structural action to applyStructural", () => {
    const remove: TutorAction = { type: "remove_entry", entry_id: "entlumen" } as TutorAction;
    expect(liveOutcome(remove, structuralBridge)).toEqual({ ok: true, note: "entry", undo: undefined });
  });

  it("returns the refusal when the page refuses the job edit", () => {
    expect(liveOutcome(swap, { applyStructural: vi.fn(), applyJob: () => ({ ok: false, error: "no" }) })).toEqual({ ok: false, error: "no" });
  });
});

describe("the resume and rules the tutor sees (v2.5 §1.3)", () => {
  it("tags each section heading with its [s:ID], next to the entry and bullet tags", () => {
    const text = tutorResumeText(FIXTURE_MASTER);
    expect(text).toContain("## EXPERIENCE [s:secexper]");
    expect(text).toContain("## PROJECTS [s:secprojs]");
    expect(text).toContain("- [e:entlumen] Lumen Analytics");
  });

  it("the rules name the structural tools and the rule for when they may be used", () => {
    for (const name of ["add_entry", "replace_entry", "remove_entry", "move_entry", "reorder_bullets", "edit_entry"]) {
      expect(TUTOR_RULES, name).toContain(name);
    }
    expect(TUTOR_RULES).toMatch(/ONLY with the structural tools/);
    expect(TUTOR_RULES).toMatch(/ask_question offering example bullets/);
  });
});
