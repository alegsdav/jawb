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
