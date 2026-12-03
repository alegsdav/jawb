import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSaveQueue } from "@/lib/saveQueue";

const microtasks = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

type Doc = { title: string };

describe("createSaveQueue saveNow and same-reference push", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("saveNow saves the value immediately, without waiting for the debounce", async () => {
    const save = vi.fn<(v: Doc) => Promise<void>>(async () => {});
    const q = createSaveQueue<Doc>({ save, delay: 800 });
    const doc = { title: "new" };
    q.saveNow(doc);
    await microtasks();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(doc);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("after saveNow(v), push(v) with the same reference does not save v a second time", async () => {
    const save = vi.fn<(v: Doc) => Promise<void>>(async () => {});
    const q = createSaveQueue<Doc>({ save, delay: 800 });
    const doc = { title: "new" };
    q.saveNow(doc);
    q.push(doc);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(doc);
    expect(q.hasPending()).toBe(false);
  });

  it("push of a different value after saveNow still saves it after the delay", async () => {
    const save = vi.fn<(v: Doc) => Promise<void>>(async () => {});
    const q = createSaveQueue<Doc>({ save, delay: 800 });
    const first = { title: "first" };
    const second = { title: "second" };
    q.saveNow(first);
    q.push(second);
    await vi.advanceTimersByTimeAsync(799);
    expect(save.mock.calls.map((c) => c[0])).toEqual([first]);
    await vi.advanceTimersByTimeAsync(1);
    expect(save.mock.calls.map((c) => c[0])).toEqual([first, second]);
  });

  it("push(a) then saveNow(b) saves b immediately and never saves a", async () => {
    const save = vi.fn<(v: Doc) => Promise<void>>(async () => {});
    const q = createSaveQueue<Doc>({ save, delay: 800 });
    const a = { title: "a" };
    const b = { title: "b" };
    q.push(a);
    q.saveNow(b);
    await microtasks();
    expect(save.mock.calls.map((c) => c[0])).toEqual([b]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save.mock.calls.map((c) => c[0])).toEqual([b]);
  });

  it("idle() after saveNow resolves once that save finishes", async () => {
    let finish!: () => void;
    const save = vi.fn<(v: Doc) => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const q = createSaveQueue<Doc>({ save, delay: 800 });
    q.saveNow({ title: "x" });
    let done = false;
    const idle = q.idle().then(() => {
      done = true;
    });
    await microtasks();
    expect(save).toHaveBeenCalledTimes(1);
    expect(done).toBe(false);
    finish();
    await idle;
    expect(done).toBe(true);
  });
});

describe("createSaveQueue handoff, seed and retry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a failed older save is not re-saved over a newer value handed off meanwhile", async () => {
    const calls: { v: Doc; resolve: () => void; reject: (e: unknown) => void }[] = [];
    const save = vi.fn<(v: Doc) => Promise<void>>(
      (v) =>
        new Promise<void>((resolve, reject) => {
          calls.push({ v, resolve, reject });
        }),
    );
    const statuses: string[] = [];
    const q = createSaveQueue<Doc>({ save, delay: 800, onStatus: (s) => statuses.push(s) });
    const a = { title: "A" };
    const b = { title: "B" };
    q.saveNow(a);
    await microtasks();
    q.saveNow(b);
    calls[0].reject(new Error("network"));
    await microtasks();
    expect(calls.length).toBe(2);
    calls[1].resolve();
    await q.idle();
    await vi.advanceTimersByTimeAsync(100000);
    expect(save.mock.calls.map((c) => c[0])).toEqual([a, b]);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("seed(v) then saveNow(v) does not save the seeded value", async () => {
    const save = vi.fn<(v: Doc) => Promise<void>>(async () => {});
    const q = createSaveQueue<Doc>({ save, delay: 800 });
    const loaded = { title: "loaded" };
    q.seed(loaded);
    q.saveNow(loaded);
    await q.idle();
    expect(save).not.toHaveBeenCalled();
  });

  it("seed(v) then push(v) does not save v, but a later push still saves", async () => {
    const save = vi.fn<(v: Doc) => Promise<void>>(async () => {});
    const q = createSaveQueue<Doc>({ save, delay: 800 });
    const loaded = { title: "loaded" };
    const edited = { title: "edited" };
    q.seed(loaded);
    q.push(loaded);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    q.push(edited);
    await vi.advanceTimersByTimeAsync(800);
    expect(save.mock.calls.map((c) => c[0])).toEqual([edited]);
  });
});
