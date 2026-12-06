import { afterEach, describe, expect, it, vi } from "vitest";
import {
  currentOpenEntry,
  ensureOpenEntry,
  loadThread,
  resetOpenEntry,
  type LoadOutcome,
  type StoredMessage,
} from "@/lib/tutor/useTutor";
import type { TutorScope } from "@/lib/tutor/types";

const JOB_ID = "00000000-0000-4000-8000-000000000001";
const JOB: TutorScope = { kind: "job", job_id: JOB_ID };
const JOB_BASE = `/api/tutor/job/${JOB_ID}`;
const THREAD_URL = `${JOB_BASE}/thread?limit=50`;
const OPENER_URL = `${JOB_BASE}/opener`;

const OPENER: StoredMessage = {
  id: "job-op-1",
  role: "assistant",
  content: "Here's how to fit this to Lumen: 2 bullets to strengthen and 1 must-have to cover. Where do you want to start?",
  actions: [{ type: "ask_question", question: "Pick a place to start.", chips: ["Fix the red ones"] }],
  created_at: "2026-12-04T09:00:00.000Z",
};

const noSleep = async () => {};
const OK: LoadOutcome = { kind: "ok", load: { messages: [], hasMore: false } };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function stubJobServer(handlers: {
  thread: () => Response;
  opener?: () => Response;
}) {
  const calls: { url: string; method: string; body?: string }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
    if (url === THREAD_URL) return handlers.thread();
    if (url === OPENER_URL && method === "POST") return (handlers.opener ?? (() => json(500, { error: "no opener" })))();
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    count: (url: string, method = "GET") => calls.filter((c) => c.url === url && c.method === method).length,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenEntry();
});

describe("loadThread in job scope", () => {
  it("a non-empty thread is shown as it is, and the opener is not called", async () => {
    const server = stubJobServer({
      thread: () => json(200, { messages: [OPENER], has_more: true }),
    });
    const out = await loadThread({ sleep: noSleep, now: () => 0 }, JOB);
    expect(out).toEqual({ kind: "ok", load: { messages: [OPENER], hasMore: true } });
    expect(server.count(OPENER_URL, "POST")).toBe(0);
  });

  it("an empty thread asks the job opener, and its message becomes the thread", async () => {
    const server = stubJobServer({
      thread: () => json(200, { messages: [], has_more: false }),
      opener: () => json(200, { message: OPENER }),
    });
    const out = await loadThread({ sleep: noSleep, now: () => 0 }, JOB);
    expect(out).toEqual({ kind: "ok", load: { messages: [OPENER], hasMore: false } });
    expect(server.count(OPENER_URL, "POST")).toBe(1);
    expect(server.count(THREAD_URL)).toBe(1);
  });

  it("an opener that returns no message makes the loader read the thread again", async () => {
    let reads = 0;
    const server = stubJobServer({
      thread: () => {
        reads++;
        return json(200, { messages: reads >= 2 ? [OPENER] : [], has_more: false });
      },
      opener: () => json(200, { message: null }),
    });
    const out = await loadThread({ sleep: noSleep, now: () => 0 }, JOB);
    expect(out).toEqual({ kind: "ok", load: { messages: [OPENER], hasMore: false } });
    expect(server.count(OPENER_URL, "POST")).toBe(1);
    expect(server.count(THREAD_URL)).toBe(2);
  });

  it("an opener that returns no message and an empty thread is an empty, usable thread", async () => {
    stubJobServer({
      thread: () => json(200, { messages: [], has_more: false }),
      opener: () => json(200, { message: null }),
    });
    const out = await loadThread({ sleep: noSleep, now: () => 0 }, JOB);
    expect(out).toEqual({ kind: "ok", load: { messages: [], hasMore: false } });
  });

  it("an opener 409 is an error with the server's text, and nothing polls", async () => {
    const text = "The job's copy isn't ready. Run the job's prep first.";
    const server = stubJobServer({
      thread: () => json(200, { messages: [], has_more: false }),
      opener: () => json(409, { error: text }),
    });
    const out = await loadThread({ sleep: noSleep, now: () => 0 }, JOB);
    expect(out).toEqual({ kind: "error", error: text });
    expect(server.count(OPENER_URL, "POST")).toBe(1);
    expect(server.count(THREAD_URL)).toBe(1);
  });

  it("the opener request carries the copy's page count when it is known", async () => {
    const server = stubJobServer({
      thread: () => json(200, { messages: [], has_more: false }),
      opener: () => json(200, { message: OPENER }),
    });
    await loadThread({ sleep: noSleep, now: () => 0 }, JOB, 2);
    expect(server.calls.find((c) => c.url === OPENER_URL && c.method === "POST")?.body).toBe(JSON.stringify({ pages: 2 }));
  });

  it("reads the page count when the opener is requested, not when the load starts", async () => {
    const server = stubJobServer({
      thread: () => json(200, { messages: [], has_more: false }),
      opener: () => json(200, { message: OPENER }),
    });
    const page: { count?: number } = {};
    const pending = loadThread({ sleep: noSleep, now: () => 0 }, JOB, () => page.count);
    page.count = 3;
    await pending;
    expect(server.calls.find((c) => c.url === OPENER_URL && c.method === "POST")?.body).toBe(JSON.stringify({ pages: 3 }));
  });

  it("the opener request sends no page count when it is not known", async () => {
    const server = stubJobServer({
      thread: () => json(200, { messages: [], has_more: false }),
      opener: () => json(200, { message: OPENER }),
    });
    await loadThread({ sleep: noSleep, now: () => 0 }, JOB);
    expect(server.calls.find((c) => c.url === OPENER_URL && c.method === "POST")?.body).toBe("{}");
  });

  it("an opener 400 is an error with the server's text", async () => {
    const text = "The job isn't ready yet. Try again in a moment.";
    stubJobServer({
      thread: () => json(200, { messages: [], has_more: false }),
      opener: () => json(400, { error: text }),
    });
    const out = await loadThread({ sleep: noSleep, now: () => 0 }, JOB);
    expect(out).toEqual({ kind: "error", error: text });
  });
});

describe("open cache per scope", () => {
  const start = async (): Promise<LoadOutcome> => OK;

  it("master and a job get separate entries", async () => {
    const master = ensureOpenEntry(start, () => 1000);
    const job = ensureOpenEntry(start, () => 2000, JOB);
    expect(job).not.toBe(master);
    expect(currentOpenEntry()).toBe(master);
    expect(currentOpenEntry(JOB)).toBe(job);
    expect(job.startedAt).toBe(2000);
    expect(master.startedAt).toBe(1000);
  });

  it("two jobs get separate entries too", () => {
    const a = ensureOpenEntry(start, () => 1, { kind: "job", job_id: "job-a" });
    const b = ensureOpenEntry(start, () => 2, { kind: "job", job_id: "job-b" });
    expect(a).not.toBe(b);
    expect(currentOpenEntry({ kind: "job", job_id: "job-a" })).toBe(a);
  });

  it("the same scope reuses its entry and does not start the load again", () => {
    const run = vi.fn(start);
    const first = ensureOpenEntry(run, () => 0, JOB);
    const second = ensureOpenEntry(run, () => 9, JOB);
    expect(second).toBe(first);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("resetOpenEntry() with no argument clears both", () => {
    ensureOpenEntry(start, () => 0);
    ensureOpenEntry(start, () => 0, JOB);
    resetOpenEntry();
    expect(currentOpenEntry()).toBeNull();
    expect(currentOpenEntry(JOB)).toBeNull();
  });

  it("resetOpenEntry(scope) clears only that scope", () => {
    const master = ensureOpenEntry(start, () => 0);
    ensureOpenEntry(start, () => 0, JOB);
    resetOpenEntry(JOB);
    expect(currentOpenEntry(JOB)).toBeNull();
    expect(currentOpenEntry()).toBe(master);
  });

  it("with no start function, a job entry loads the job's thread", async () => {
    stubJobServer({
      thread: () => json(200, { messages: [OPENER], has_more: false }),
    });
    const entry = ensureOpenEntry(undefined, () => 0, JOB);
    await expect(entry.promise).resolves.toEqual({ kind: "ok", load: { messages: [OPENER], hasMore: false } });
  });
});
