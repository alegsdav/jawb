import { describe, expect, it } from "vitest";
import {
  aliasOrbClock,
  BACK_RISEN_Y,
  clearOrbClock,
  fillLevel,
  FRONT_RISEN_Y,
  levelToY,
  orbClockStart,
  START_Y,
  startOrbClock,
  topUp,
  xPhase,
} from "@/lib/orbFill";

describe("fillLevel", () => {
  it("is empty at the start", () => {
    expect(fillLevel(0)).toBe(0);
  });

  it("is about a third full at 15 seconds", () => {
    expect(fillLevel(15_000)).toBeGreaterThan(0.3);
    expect(fillLevel(15_000)).toBeLessThan(0.4);
  });

  it("is about 85% full at 65 seconds", () => {
    expect(fillLevel(65_000)).toBeGreaterThanOrEqual(0.84);
    expect(fillLevel(65_000)).toBeLessThanOrEqual(0.86);
  });

  it("is still below the top at 2 minutes", () => {
    expect(fillLevel(130_000)).toBeGreaterThan(0.97);
    expect(fillLevel(130_000)).toBeLessThan(1);
  });

  it("only goes up over time", () => {
    const samples = Array.from({ length: 200 }, (_, i) => fillLevel(i * 1000));
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThanOrEqual(samples[i - 1]);
    }
  });

  it("treats negative elapsed time as empty", () => {
    expect(fillLevel(-5_000)).toBe(0);
  });
});

describe("levelToY", () => {
  it("sits at the start line when empty", () => {
    expect(levelToY(0, BACK_RISEN_Y)).toBe(START_Y);
    expect(levelToY(0, FRONT_RISEN_Y)).toBe(START_Y);
  });

  it("sits halfway at 0.5", () => {
    expect(levelToY(0.5, BACK_RISEN_Y)).toBeCloseTo((START_Y + BACK_RISEN_Y) / 2);
  });

  it("reaches the risen line when full", () => {
    expect(levelToY(1, BACK_RISEN_Y)).toBeCloseTo(BACK_RISEN_Y);
    expect(levelToY(1, FRONT_RISEN_Y)).toBeCloseTo(FRONT_RISEN_Y);
  });

  it("clamps levels outside 0 to 1", () => {
    expect(levelToY(-1, BACK_RISEN_Y)).toBe(START_Y);
    expect(levelToY(2, BACK_RISEN_Y)).toBeCloseTo(BACK_RISEN_Y);
  });
});

describe("xPhase", () => {
  it("is 0 at the start of a cycle", () => {
    expect(xPhase(0, 4000)).toBe(0);
  });

  it("is a fraction of the cycle", () => {
    expect(xPhase(1000, 4000)).toBeCloseTo(0.25);
  });

  it("wraps after a full cycle", () => {
    expect(xPhase(4000, 4000)).toBe(0);
    expect(xPhase(5000, 4000)).toBeCloseTo(0.25);
  });

  it("stays in [0, 1) for negative elapsed time", () => {
    expect(xPhase(-1000, 4000)).toBeCloseTo(0.75);
    expect(xPhase(-4000, 4000)).toBe(0);
    for (const elapsed of [-9_500, -1, 0, 1, 3_999, 12_345]) {
      const phase = xPhase(elapsed, 3000);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(1);
    }
  });
});

describe("topUp", () => {
  it("starts at the level it was given", () => {
    expect(topUp(0.5, 0)).toBe(0.5);
  });

  it("is partway at 200 ms", () => {
    expect(topUp(0.5, 200)).toBeCloseTo(0.9375);
  });

  it("is exactly full at 400 ms and after", () => {
    expect(topUp(0.5, 400)).toBe(1);
    expect(topUp(0.5, 10_000)).toBe(1);
  });

  it("never goes below the level it started from", () => {
    let last = 0.85;
    for (let ms = 0; ms <= 400; ms += 20) {
      const level = topUp(0.85, ms);
      expect(level).toBeGreaterThanOrEqual(last);
      last = level;
    }
  });
});

describe("orb clock store", () => {
  it("reads back the start time, then clears it", () => {
    startOrbClock("add-1", 1_000);
    expect(orbClockStart("add-1")).toBe(1_000);
    clearOrbClock("add-1");
    expect(orbClockStart("add-1")).toBeUndefined();
  });

  it("uses the current time when none is given", () => {
    const before = Date.now();
    startOrbClock("add-now");
    const started = orbClockStart("add-now");
    expect(started).toBeGreaterThanOrEqual(before);
    expect(started).toBeLessThanOrEqual(Date.now());
    clearOrbClock("add-now");
  });

  it("copies the start time to a new key", () => {
    startOrbClock("add-2", 2_000);
    aliasOrbClock("add-2", "job-2");
    expect(orbClockStart("job-2")).toBe(2_000);
    expect(orbClockStart("add-2")).toBe(2_000);
    clearOrbClock("add-2");
    clearOrbClock("job-2");
  });

  it("does nothing when aliasing a missing key", () => {
    aliasOrbClock("missing-key", "job-3");
    expect(orbClockStart("job-3")).toBeUndefined();
  });

  it("returns undefined for a missing or empty key", () => {
    expect(orbClockStart(null)).toBeUndefined();
    expect(orbClockStart(undefined)).toBeUndefined();
    expect(orbClockStart("")).toBeUndefined();
  });

  it("returns the start time only while it is fresh when a max age is given", () => {
    startOrbClock("add-fresh", 100_000);
    expect(orbClockStart("add-fresh", 60_000, 150_000)).toBe(100_000);
    expect(orbClockStart("add-fresh", 60_000, 160_000)).toBe(100_000);
    expect(orbClockStart("add-fresh", 60_000, 160_001)).toBeUndefined();
    clearOrbClock("add-fresh");
  });

  it("prunes entries older than ten minutes when a new clock starts", () => {
    startOrbClock("add-old", 0);
    startOrbClock("add-five", 6 * 60_000);
    startOrbClock("add-new", 11 * 60_000);
    expect(orbClockStart("add-old")).toBeUndefined();
    expect(orbClockStart("add-five")).toBe(6 * 60_000);
    expect(orbClockStart("add-new")).toBe(11 * 60_000);
    clearOrbClock("add-five");
    clearOrbClock("add-new");
  });
});
