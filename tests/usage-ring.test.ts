import { describe, expect, it } from "vitest";
import type { UsageSummary } from "@/lib/tutor/api-contract";
import { bucketFraction, ringBuckets, ringLabel, ringState } from "@/lib/usageRing";

const b = (used: number, limit: number) => ({ used, limit, remaining: Math.max(0, limit - used), resetAt: null });

const summary = (over: Partial<{ heavy: ReturnType<typeof b>; light: ReturnType<typeof b> }> = {}, tutor?: boolean): UsageSummary => ({
  available: true,
  heavy: over.heavy ?? b(0, 10),
  light: over.light ?? b(0, 120),
  ...(tutor === false ? {} : { tutor: { hour: b(0, 60), day: b(0, 300) } }),
});

describe("ringState", () => {
  it("is empty and ok when usage isn't available (loading, or before migration 0004)", () => {
    expect(ringState(null)).toEqual({ fraction: 0, tone: "ok", worst: null });
    expect(ringState(undefined)).toEqual({ fraction: 0, tone: "ok", worst: null });
    expect(ringState({ available: false })).toEqual({ fraction: 0, tone: "ok", worst: null });
  });

  it("fills toward the bucket closest to its limit, whichever it is", () => {
    const s = ringState(summary({ heavy: b(2, 10), light: b(0, 120) }));
    expect(s.fraction).toBeCloseTo(0.2);
    expect(s.worst).toEqual({ label: "analyses today", used: 2, limit: 10 });
    expect(s.tone).toBe("ok");
  });

  it("uses the tutor buckets when they are there, naming the hour or the day", () => {
    const s = ringState({ available: true, heavy: b(0, 10), light: b(0, 120), tutor: { hour: b(12, 60), day: b(250, 300) } });
    expect(s.worst).toEqual({ label: "tutor messages today", used: 250, limit: 300 });
    expect(s.fraction).toBeCloseTo(250 / 300);
    expect(ringState({ available: true, heavy: b(0, 10), light: b(0, 120), tutor: { hour: b(45, 60), day: b(0, 300) } }).worst?.label)
      .toBe("tutor messages this hour");
  });

  it("is missing tutor buckets before migration 0013 and still works on the other two", () => {
    const s = ringState(summary({ heavy: b(8, 10) }, false));
    expect(ringBuckets(summary({}, false)).map((x) => x.label)).toEqual(["analyses today", "quick actions this hour"]);
    expect(s.worst?.label).toBe("analyses today");
    expect(s.tone).toBe("warn");
  });

  it("turns amber at 80 per cent used and red at the limit", () => {
    expect(ringState(summary({ heavy: b(7, 10) })).tone).toBe("ok");
    expect(ringState(summary({ heavy: b(8, 10) })).tone).toBe("warn");
    expect(ringState(summary({ heavy: b(9, 10) })).tone).toBe("warn");
    expect(ringState(summary({ heavy: b(10, 10) }))).toMatchObject({ fraction: 1, tone: "full" });
  });

  it("a bucket with limit 0 means AI is off for the user, so the ring is full", () => {
    const s = ringState(summary({ light: b(0, 0) }));
    expect(s.tone).toBe("full");
    expect(s.fraction).toBe(1);
    expect(s.worst).toEqual({ label: "quick actions this hour", used: 0, limit: 0 });
  });

  it("never goes past full, even if used is over the limit", () => {
    expect(ringState(summary({ heavy: b(12, 10) })).fraction).toBe(1);
  });

  it("keeps the first bucket when two are equally close to their limit", () => {
    expect(ringState(summary({ heavy: b(5, 10), light: b(60, 120) })).worst?.label).toBe("analyses today");
  });
});

describe("bucketFraction", () => {
  it("is 0 for an unused bucket and 1 for limit 0", () => {
    expect(bucketFraction(b(0, 10))).toBe(0);
    expect(bucketFraction(b(0, 0))).toBe(1);
  });
});

describe("ringLabel", () => {
  it("reads as the accessible name: worst bucket, used of limit", () => {
    expect(ringLabel(ringState({ available: true, heavy: b(0, 10), light: b(0, 120), tutor: { hour: b(12, 60), day: b(0, 300) } })))
      .toBe("AI usage: tutor messages this hour 12 of 60");
    expect(ringLabel(ringState(null))).toBe("AI usage");
  });
});
