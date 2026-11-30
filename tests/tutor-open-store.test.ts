import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureOpenEntry, currentOpenEntry, resetOpenEntry, type LoadOutcome } from "@/lib/tutor/useTutor";
import { elapsedSeconds, formatElapsed } from "@/lib/elapsed";

// The first open lives outside React (item 1): a remount reuses the load in flight, and the timer counts from its start.

const OK: LoadOutcome = { kind: "ok", load: { messages: [], hasMore: false } };

afterEach(() => resetOpenEntry());

describe("ensureOpenEntry (first open kept outside React)", () => {
  it("hands the same promise to two callers and starts the load once", async () => {
    const start = vi.fn(async (): Promise<LoadOutcome> => OK);
    const first = ensureOpenEntry(start, () => 1000);
    const second = ensureOpenEntry(start, () => 9999);
    expect(second).toBe(first);
    expect(second.promise).toBe(first.promise);
    expect(start).toHaveBeenCalledTimes(1);
    await expect(second.promise).resolves.toEqual(OK);
  });

  it("keeps the original start time for a later caller", () => {
    const first = ensureOpenEntry(async () => OK, () => 1000);
    const later = ensureOpenEntry(async () => OK, () => 61_000);
    expect(later.startedAt).toBe(1000);
    expect(first.startedAt).toBe(1000);
  });

  it("records the outcome once it settles, for a remount to find", async () => {
    const entry = ensureOpenEntry(async () => OK, () => 0);
    expect(entry.result).toBeUndefined();
    await entry.promise;
    expect(currentOpenEntry()?.result).toEqual(OK);
  });

  it("a reset forgets the entry, so the next caller loads again", () => {
    const start = vi.fn(async (): Promise<LoadOutcome> => OK);
    ensureOpenEntry(start, () => 0);
    resetOpenEntry();
    expect(currentOpenEntry()).toBeNull();
    ensureOpenEntry(start, () => 5);
    expect(start).toHaveBeenCalledTimes(2);
  });
});

describe("loading timer counts from the original start (item 1)", () => {
  it("counts whole seconds from startedAt, not from the remount", () => {
    const startedAt = 1_000_000;
    // Remounted 65.4s after the load started: the label reads 1m 5s, not 0s.
    expect(elapsedSeconds(startedAt, startedAt + 65_400)).toBe(65);
    expect(formatElapsed(elapsedSeconds(startedAt, startedAt + 65_400))).toBe("1m 5s");
  });

  it("never goes negative and formats under a minute as seconds", () => {
    expect(elapsedSeconds(2000, 1000)).toBe(0);
    expect(formatElapsed(0)).toBe("0s");
    expect(formatElapsed(59)).toBe("59s");
    expect(formatElapsed(60)).toBe("1m 0s");
  });
});
