import { describe, expect, it } from "vitest";
import type { TutorActionResult } from "../src/lib/tutor/actions";
import { FIXTURE_FACTS, FIXTURE_OPENER, FIXTURE_THREAD } from "../src/lib/tutor/fixtures";
import {
  actionTarget,
  factsFromMessages,
  isActionResult,
  lastUserText,
  latestActionTarget,
  toUIMessage,
  toUIMessages,
  undoEntryFor,
  undoLabel,
  UNDO_LINGER_MS,
  type StoredMessage,
  type UndoEntry,
} from "../src/lib/tutor/useTutor";
import type { TutorMessage } from "../src/lib/tutor/types";

describe("history to UI messages", () => {
  it("maps a stored message to a text part and one data-action part per action", () => {
    const ui = toUIMessage(FIXTURE_THREAD[1]);
    expect(ui.id).toBe(FIXTURE_THREAD[1].id);
    expect(ui.role).toBe("assistant");
    const texts = ui.parts.filter((p) => p.type === "text");
    const actions = ui.parts.filter((p) => p.type === "data-action");
    expect(texts).toHaveLength(1);
    expect(actions).toHaveLength(FIXTURE_THREAD[1].actions.length);
    expect(texts[0]).toEqual({ type: "text", text: FIXTURE_THREAD[1].content });
  });

  it("keys each action by message id and position, and carries the action unchanged", () => {
    const ui = toUIMessage(FIXTURE_THREAD[3]);
    const actions = ui.parts.flatMap((p) => (p.type === "data-action" ? [p] : []));
    actions.forEach((part, i) => {
      expect(part.id).toBe(`${FIXTURE_THREAD[3].id}:${i}`);
      // The stored result goes to the client as it is: the action, and the applied result the store kept.
      expect(part.data).toEqual(FIXTURE_THREAD[3].actions[i]);
      expect(part.data.action).toEqual((FIXTURE_THREAD[3].actions[i] as TutorActionResult).action);
    });
  });

  it("maps a user message with no actions to a single text part", () => {
    const ui = toUIMessage(FIXTURE_THREAD[0]);
    expect(ui.role).toBe("user");
    expect(ui.parts).toEqual([{ type: "text", text: FIXTURE_THREAD[0].content }]);
  });

  it("drops the text part when the content is empty and keeps the actions", () => {
    const m: TutorMessage = { ...FIXTURE_OPENER, content: "", actions: FIXTURE_OPENER.actions };
    const ui = toUIMessage(m);
    expect(ui.parts.map((p) => p.type)).toEqual(["data-action"]);
  });

  it("keeps the thread order", () => {
    const ui = toUIMessages(FIXTURE_THREAD);
    expect(ui.map((m) => m.id)).toEqual(FIXTURE_THREAD.map((m) => m.id));
  });

  it("maps the opener like any stored message", () => {
    const [ui] = toUIMessages([FIXTURE_OPENER]);
    expect(ui.parts[0]).toEqual({ type: "text", text: FIXTURE_OPENER.content });
    expect(ui.parts.filter((p) => p.type === "data-action")).toHaveLength(1);
  });
});

describe("stored actions: bare and persisted result shapes", () => {
  const fact = FIXTURE_FACTS[0];
  const msg = (actions: StoredMessage["actions"]): StoredMessage => ({
    id: "m-shape",
    role: "assistant",
    content: "ok",
    actions,
    created_at: "2026-11-12T18:00:00.000Z",
  });

  it("maps a persisted result as-is, keeping its id and applied data", () => {
    const result: TutorActionResult = { id: "stable-1", action: { type: "save_fact", text: fact.text }, applied: { fact } };
    const ui = toUIMessage(msg([result]));
    const part = ui.parts.find((p) => p.type === "data-action");
    expect(part?.id).toBe("stable-1");
    expect(part?.type === "data-action" && part.data).toEqual(result);
    expect(undoEntryFor(result, 0)?.factId).toBe(fact.id);
  });

  it("wraps a bare action with the deterministic id message:index", () => {
    const ui = toUIMessage(msg([{ type: "save_fact", text: fact.text }, { type: "set_goal", goals: ["a"] }]));
    const parts = ui.parts.flatMap((p) => (p.type === "data-action" ? [p] : []));
    expect(parts.map((p) => p.id)).toEqual(["m-shape:0", "m-shape:1"]);
    expect(parts[0].data).toEqual({ id: "m-shape:0", action: { type: "save_fact", text: fact.text } });
  });

  it("maps a mixed list in order, with each shape handled on its own", () => {
    const result: TutorActionResult = { id: "r", action: { type: "set_goal", goals: ["b"] } };
    const ui = toUIMessage(msg([{ type: "ask_question", question: "Where?" }, result]));
    const parts = ui.parts.flatMap((p) => (p.type === "data-action" ? [p] : []));
    expect(parts.map((p) => p.id)).toEqual(["m-shape:0", "r"]);
    expect(parts[1].data).toEqual(result);
  });

  it("recognises a result by its id and action, not by a field of a bare action", () => {
    expect(isActionResult({ type: "set_goal", goals: [] })).toBe(false);
    expect(isActionResult({ id: "x", action: { type: "set_goal", goals: [] } })).toBe(true);
  });
});

describe("lastUserText", () => {
  it("returns the text of the last user message", () => {
    // The thread's user messages are at indexes 0, 2 and 4; the last one is the tutoring message.
    expect(lastUserText(toUIMessages(FIXTURE_THREAD))).toBe(FIXTURE_THREAD[4].content);
  });

  it("returns an empty string when there is no user message", () => {
    expect(lastUserText([toUIMessage(FIXTURE_OPENER)])).toBe("");
  });
});

describe("focus targets", () => {
  it("reads the bullet or entry an action names", () => {
    expect(actionTarget({ type: "propose_edit", bullet_id: "bulletl2", after: "x", why: "y", sources: [] })).toEqual({ bullet_id: "bulletl2" });
    expect(actionTarget({ type: "propose_edit", entry_id: "entlumen", after: "x", why: "y", sources: [] })).toEqual({ entry_id: "entlumen" });
    expect(actionTarget({ type: "show_examples", topic: "t", bullets: ["a", "b"], for_bullet_id: "bulletl1" })).toEqual({ bullet_id: "bulletl1" });
    expect(actionTarget({ type: "ask_question", question: "q" })).toBeNull();
  });

  it("focuses on the latest action only", () => {
    const withEdit = toUIMessages(FIXTURE_THREAD);
    // The last message's last action is show_examples for bulletl1.
    expect(latestActionTarget(withEdit)).toEqual({ bullet_id: "bulletl1" });
    // Adding a later action that names nothing clears the target: the latest action decides.
    const later = toUIMessages([
      ...FIXTURE_THREAD,
      { id: "later", role: "assistant", content: "ok", actions: [{ type: "ask_question", question: "Next?" }], created_at: "2026-11-12T19:00:00.000Z" },
    ]);
    expect(latestActionTarget(later)).toBeNull();
  });
});

describe("undo entries", () => {
  const now = 1_000_000;

  it("makes a saved fact undoable by its fact id", () => {
    const result: TutorActionResult = {
      id: "a1",
      action: { type: "save_fact", text: FIXTURE_FACTS[0].text },
      applied: { fact: FIXTURE_FACTS[0] },
    };
    expect(undoEntryFor(result, now)).toEqual({
      actionId: "a1",
      factId: FIXTURE_FACTS[0].id,
      kind: "saved",
      text: FIXTURE_FACTS[0].text,
      expiresAt: now + UNDO_LINGER_MS,
    });
  });

  it("makes an updated fact undoable with the previous text", () => {
    const result: TutorActionResult = {
      id: "a2",
      action: { type: "update_fact", fact_id: FIXTURE_FACTS[1].id, text: "Cut nightly ETL runtime by 40%" },
      applied: { fact: FIXTURE_FACTS[1], previous_text: "Cut nightly ETL runtime by 35%" },
    };
    const entry = undoEntryFor(result, now);
    expect(entry).toMatchObject({ kind: "updated", factId: FIXTURE_FACTS[1].id, previous_text: "Cut nightly ETL runtime by 35%" });
  });

  it("has nothing to undo for history actions (no applied data) or other actions", () => {
    expect(undoEntryFor({ id: "h", action: { type: "save_fact", text: "x" } }, now)).toBeNull();
    expect(undoEntryFor({ id: "h", action: { type: "update_fact", fact_id: FIXTURE_FACTS[0].id, text: "x" } }, now)).toBeNull();
    expect(undoEntryFor({ id: "h", action: { type: "set_goal", goals: ["a"] } }, now)).toBeNull();
  });

  it("collects the facts the thread saved, for source dates", () => {
    const facts = factsFromMessages([
      {
        id: "x",
        role: "assistant",
        parts: [{ type: "data-action", id: "x:0", data: { id: "x:0", action: { type: "save_fact", text: FIXTURE_FACTS[0].text }, applied: { fact: FIXTURE_FACTS[0] } } }],
      },
    ]);
    expect(facts.get(FIXTURE_FACTS[0].id)).toEqual({ text: FIXTURE_FACTS[0].text, source: "tutor", created_at: FIXTURE_FACTS[0].created_at });
  });
});

describe("undo strip label", () => {
  const entry = (kind: "saved" | "updated", i: number): UndoEntry => ({
    actionId: `a${i}`,
    factId: `f${i}`,
    kind,
    text: "x",
    expiresAt: 0,
  });

  it("says Remembered for one or more saved facts", () => {
    expect(undoLabel([entry("saved", 1)])).toBe("Remembered 1 fact just now");
    expect(undoLabel([entry("saved", 1), entry("saved", 2)])).toBe("Remembered 2 facts just now");
  });

  it("says Updated with facts for updates, never changes", () => {
    expect(undoLabel([entry("updated", 1)])).toBe("Updated 1 fact just now");
    expect(undoLabel([entry("updated", 1), entry("updated", 2)])).toBe("Updated 2 facts just now");
  });

  it("counts mixed saves and updates as changes", () => {
    expect(undoLabel([entry("saved", 1), entry("updated", 2)])).toBe("2 changes just now");
    expect(undoLabel([entry("updated", 1), entry("saved", 2), entry("saved", 3)])).toBe("3 changes just now");
  });

  it("is empty with no entries", () => {
    expect(undoLabel([])).toBe("");
  });
});

describe("undo safety for de-duplicated facts", () => {
  it("offers no undo when save_fact matched an existing fact", async () => {
    const { undoEntryFor } = await import("@/lib/tutor/useTutor");
    const fact = { id: "f0000000-0000-4000-8000-000000000001", text: "Led a team of 4", source: "tutor", active: true, resume_id: null, bullet_id: null, entry_id: null, experience_id: null, message_id: null, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z" } as const;
    const base = { id: "t:1", action: { type: "save_fact", text: "Led a team of 4" } } as const;
    expect(undoEntryFor({ ...base, applied: { fact: { ...fact } } } as never, 0)).not.toBeNull();
    expect(undoEntryFor({ ...base, applied: { fact: { ...fact }, duplicate: true } } as never, 0)).toBeNull();
  });
});
