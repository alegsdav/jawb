import { afterEach, describe, expect, it, vi } from "vitest";
import {
  actionIds,
  factsFromMessages,
  hasLaterUserMessage,
  loadThread,
  pollForOpener,
  toUIMessages,
  undoEntriesFromHistory,
  UNDO_LINGER_MS,
  type StoredMessage,
} from "@/lib/tutor/useTutor";
import type { TutorActionResult } from "@/lib/tutor/actions";
import type { Fact } from "@/lib/types";

// The first open (B4), the undo window after a reload (B6), the question replies (B9) and the sources (B8).

const OPENER: StoredMessage = {
  id: "op-1",
  role: "assistant",
  content: "Your Campus IT Help Desk bullets show real scale. Would you like to add numbers, or find experience you're forgetting?",
  actions: [{ type: "ask_question", question: "Where should we start?", chips: ["Add numbers", "Forgotten work"] }],
  created_at: "2026-11-30T09:00:00.000Z",
};

const noSleep = async () => {};

describe("pollForOpener (B4)", () => {
  it("returns as soon as the thread has a message", async () => {
    let calls = 0;
    const found = await pollForOpener(
      async () => {
        calls++;
        return calls < 3 ? [] : [OPENER];
      },
      { sleep: noSleep, now: () => 0, intervalMs: 3000, limitMs: 120000 },
    );
    expect(found).toEqual([OPENER]);
    expect(calls).toBe(3);
  });

  it("keeps trying through network errors", async () => {
    let calls = 0;
    const found = await pollForOpener(
      async () => {
        calls++;
        if (calls === 1) throw new Error("offline");
        return [OPENER];
      },
      { sleep: noSleep, now: () => 0 },
    );
    expect(found).toEqual([OPENER]);
  });

  it("gives up after the limit (two minutes by default), returning null", async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const found = await pollForOpener(async () => [], {
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    expect(found).toBeNull();
    expect(sleeps.every((ms) => ms === 3000)).toBe(true);
    expect(clock).toBeLessThanOrEqual(120_000);
    expect(clock).toBeGreaterThan(120_000 - 3000);
  });
});

describe("loadThread: a first open another request is writing (B4)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A fake server: the thread is empty until the other request's opener lands; onboard answers 409 at first. */
  function fakeServer(opts: { onboardStatus: number; openerAfterPolls: number }) {
    let polls = 0;
    let opener: StoredMessage | null = null;
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/tutor/thread")) {
        polls++;
        if (polls > opts.openerAfterPolls) opener = OPENER;
        return json(200, { messages: opener ? [opener] : [], has_more: false });
      }
      if (url === "/api/tutor/onboard" && init?.method === "POST") {
        if (opts.onboardStatus === 409) return json(409, { error: "The tutor is still setting up. Try again in a moment." });
        opener = OPENER;
        return json(200, { message: OPENER });
      }
      return json(404, { error: "not found" });
    });
    vi.stubGlobal("fetch", fetchMock);
    return { fetchMock, polls: () => polls };
  }

  it("a 409 from onboard is not an error: the loader waits and then shows the opener", async () => {
    const server = fakeServer({ onboardStatus: 409, openerAfterPolls: 2 });
    const out = await loadThread({ sleep: noSleep, now: () => 0 });
    expect(out).toEqual({ kind: "ok", load: { messages: [OPENER], hasMore: false } });
    expect(server.polls()).toBeGreaterThanOrEqual(3);
  });

  it("a network error on onboard waits the same way", async () => {
    let polls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith("/api/tutor/thread")) {
          polls++;
          const messages = polls >= 2 ? [OPENER] : [];
          return new Response(JSON.stringify({ messages, has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (init?.method === "POST") throw new TypeError("Failed to fetch");
        return new Response("{}", { status: 404 });
      }),
    );
    const out = await loadThread({ sleep: noSleep, now: () => 0 });
    expect(out.kind).toBe("ok");
  });

  it("an opener that never appears is 'stuck' (the retry offer), not a red error", async () => {
    let clock = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("/api/tutor/thread")) {
          return new Response(JSON.stringify({ messages: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ error: "The tutor is still setting up. Try again in a moment." }), { status: 409 });
      }),
    );
    const out = await loadThread({ now: () => clock, sleep: async (ms) => void (clock += ms) });
    expect(out).toEqual({ kind: "stuck" });
  });

  it("a real server error on onboard is an error the student can retry, and does not poll", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("/api/tutor/thread")) {
          return new Response(JSON.stringify({ messages: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ error: "The tutor couldn't answer. Try again in a minute." }), { status: 502 });
      }),
    );
    const out = await loadThread({ sleep: noSleep, now: () => 0 });
    expect(out).toEqual({ kind: "error", error: "The tutor couldn't answer. Try again in a minute." });
  });
});

describe("undo after a reload (B6)", () => {
  const now = Date.parse("2026-11-30T09:10:00.000Z");
  const fact = (id: string): Fact => ({
    id, text: "Cut build time by 40%", source: "tutor", active: true, resume_id: null, bullet_id: null, entry_id: null,
    experience_id: null, message_id: null, created_at: "2026-11-30T09:09:50.000Z", updated_at: "2026-11-30T09:09:50.000Z",
  } as unknown as Fact);
  const savedAction = (id: string, f: Fact): TutorActionResult => ({ id, action: { type: "save_fact", text: f.text }, applied: { fact: f } });
  const message = (id: string, at: string, actions: TutorActionResult[]): StoredMessage => ({
    id, role: "assistant", content: "Remembered.", actions, created_at: at,
  });

  it("history older than the linger window never offers Don't save", () => {
    const old = message("m-old", "2026-11-30T08:00:00.000Z", [savedAction("a-old", fact("f-old"))]);
    expect(undoEntriesFromHistory([old], now)).toEqual([]);
  });

  it("a change made within the window still offers undo, until the window ends", () => {
    const recent = message("m-new", new Date(now - 5_000).toISOString(), [savedAction("a-new", fact("f-new"))]);
    const entries = undoEntriesFromHistory([recent], now);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actionId: "a-new", factId: "f-new", kind: "saved" });
    expect(entries[0].expiresAt - (now - 5_000)).toBe(UNDO_LINGER_MS);
    expect(undoEntriesFromHistory([recent], now + UNDO_LINGER_MS)).toEqual([]);
  });

  it("a duplicate, and a message from the student, never produce an entry", () => {
    const dup: TutorActionResult = { id: "a-dup", action: { type: "save_fact", text: "x" }, applied: { fact: fact("f-dup"), duplicate: true } };
    const recent = new Date(now - 1000).toISOString();
    expect(undoEntriesFromHistory([message("m-d", recent, [dup])], now)).toEqual([]);
    const userMsg: StoredMessage = { id: "u", role: "user", content: "hi", actions: [], created_at: recent };
    expect(undoEntriesFromHistory([userMsg], now)).toEqual([]);
  });

  it("the ids of the loaded actions are known, so they never join the stack as new", () => {
    const ids = actionIds(toUIMessages([message("m-x", "2026-11-30T08:00:00.000Z", [savedAction("a-x", fact("f-x"))])]));
    expect(ids).toEqual(["a-x"]);
  });
});

describe("question replies after a later message (B9)", () => {
  it("is false for the last message and true once the student has written after it", () => {
    const thread = [
      { role: "assistant" },
      { role: "user" },
      { role: "assistant" },
    ];
    expect(hasLaterUserMessage(thread, 2)).toBe(false);
    expect(hasLaterUserMessage(thread, 0)).toBe(true);
  });

  it("an assistant message after the question does not count as an answer", () => {
    expect(hasLaterUserMessage([{ role: "assistant" }, { role: "assistant" }], 0)).toBe(false);
  });
});

describe("source dates on an edit (B8)", () => {
  it("a cited fact's date comes from the edit's own sources, when the fact is not in the thread", () => {
    const messages = toUIMessages([
      {
        id: "m-e",
        role: "assistant",
        content: "",
        created_at: "2026-11-30T09:00:00.000Z",
        actions: [
          {
            id: "e1",
            action: { type: "propose_edit", after: "x", why: "y", sources: [{ kind: "fact", fact_id: "f-9" }] },
            applied: { sources: [{ fact_id: "f-9", text: "Led a team of 9", created_at: "2026-11-12T10:00:00.000Z" }] },
          } as TutorActionResult,
        ],
      },
    ]);
    const facts = factsFromMessages(messages);
    expect(facts.get("f-9")).toEqual({ text: "Led a team of 9", created_at: "2026-11-12T10:00:00.000Z" });
  });
});
