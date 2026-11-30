import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LanguageModel } from "ai";
import type { TutorMessage } from "@/lib/tutor/types";
import type { ReactDeps, ReactContext } from "@/lib/tutor/react";
import type { NudgeState } from "@/lib/tutor/types";
import { FIXTURE_FACTS, FIXTURE_MASTER, FIXTURE_PRIORITIES, FIXTURE_PROFILE } from "@/lib/tutor/fixtures";

const generateObjectMock = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ generateObject: (args: unknown) => generateObjectMock(args) }));

import { runReact, textHash } from "@/lib/tutor/react";

const ENTRY = "entlumen";
const BULLET = "bulletl1";
const T0 = Date.parse("2026-11-30T10:00:00.000Z");
const MIN = 60 * 1000;

/** The model says: this bullet is weak, show two examples (no numbers, so the guard accepts them). */
function modelSaysWeakWithExamples() {
  generateObjectMock.mockResolvedValue({
    object: {
      weak_bullet_ids: [BULLET],
      nudge: {
        bullet_id: BULLET,
        critique: "This bullet would hit harder with a clear result.",
        kind: "examples",
        examples: ["Built a Python data-quality checker that stopped bad ingest batches before dashboards", "Built ingest checks that caught bad batches early"],
      },
    },
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
  });
}

/** An in-memory stand-in for the Supabase side: nudge_state and the messages the thread receives. */
function fakeDeps(initialState: NudgeState = {}) {
  const state = { nudgeState: initialState as NudgeState, priorities: FIXTURE_PRIORITIES };
  const posted: TutorMessage[] = [];
  const deps: ReactDeps = {
    async load(): Promise<ReactContext> {
      return {
        profile: { ...FIXTURE_PROFILE, settings: { nudges: "on" } },
        nudgeState: state.nudgeState,
        facts: FIXTURE_FACTS,
        master: FIXTURE_MASTER,
      };
    },
    async saveMessage(message) {
      const saved = { id: `m${posted.length + 1}`, ...message, created_at: new Date(T0).toISOString() } as unknown as TutorMessage;
      posted.push(saved);
      return saved;
    },
    async saveState(next) {
      state.nudgeState = next.nudgeState;
      state.priorities = next.priorities;
    },
    withBudget: (fn) => fn({ add() {} } as never),
  };
  return { deps, state, posted };
}

/** A re-check of the one entry's bullet with this text (a new text each time, so it counts as changed). */
const recheck = (text: string) => ({ entry_id: ENTRY, bullets: [{ bullet_id: BULLET, text }] });
const MODEL = {} as LanguageModel;

beforeEach(() => generateObjectMock.mockReset());

describe("nudge cooldown (runReact)", () => {
  it("two re-checks a minute apart with level on post exactly one nudge, and keep last_nudge_at", async () => {
    modelSaysWeakWithExamples();
    const { deps, state, posted } = fakeDeps();

    const first = await runReact(deps, MODEL, recheck("Built a data-quality checker in Python"), { now: () => T0, nonce: "n" });
    expect(first.nudged).toBe(true);
    expect(posted).toHaveLength(1);
    expect(state.nudgeState.last_nudge_at).toBe(new Date(T0).toISOString());

    // A second, different edit a minute later: it is re-checked (its text changed) but the cooldown holds.
    const second = await runReact(deps, MODEL, recheck("Built a data-quality checker in Python that flags bad batches"), {
      now: () => T0 + MIN,
      nonce: "n",
    });
    expect(second.nudged).toBe(false);
    expect(posted).toHaveLength(1);
    expect(state.nudgeState.last_nudge_at).toBe(new Date(T0).toISOString());
    // The re-check still recorded the new text as checked, so the bullet isn't re-checked for nothing.
    expect(state.nudgeState.checked?.[BULLET]).toBe(textHash("Built a data-quality checker in Python that flags bad batches"));
    // The second call was told no nudge is allowed.
    expect(String(generateObjectMock.mock.calls[1][0].prompt)).toContain("A nudge is NOT allowed now");
  });

  it("a nudge is allowed again once the on-interval (10 minutes) has passed", async () => {
    modelSaysWeakWithExamples();
    const { deps, posted } = fakeDeps();
    await runReact(deps, MODEL, recheck("First wording of the bullet"), { now: () => T0, nonce: "n" });
    await runReact(deps, MODEL, recheck("Second wording of the bullet"), { now: () => T0 + 11 * MIN, nonce: "n" });
    expect(posted).toHaveLength(2);
  });

  it("the state write keeps last_nudge_at even when the re-check posts nothing", async () => {
    const last = new Date(T0 - 60 * MIN).toISOString();
    generateObjectMock.mockResolvedValue({ object: { weak_bullet_ids: [], nudge: null }, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } });
    const { deps, state } = fakeDeps({ last_nudge_at: last, checked: {} });
    await runReact(deps, MODEL, recheck("A bullet with no nudge needed"), { now: () => T0, nonce: "n" });
    expect(state.nudgeState.last_nudge_at).toBe(last);
  });
});
