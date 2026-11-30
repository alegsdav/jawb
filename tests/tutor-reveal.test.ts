import { describe, expect, it } from "vitest";
import { countRevealWords, isRevealed, nextRevealCount, parseTutorText, revealStep } from "@/lib/tutor/richText";

// The reply's word reveal (item 2): the cursor's pace, and that it counts the words the renderer shows.

describe("revealStep", () => {
  it("advances one word at a time while close to the stream", () => {
    expect(revealStep(0)).toBe(1);
    expect(revealStep(1)).toBe(1);
    expect(revealStep(20)).toBe(1);
  });

  it("speeds up in proportion to the backlog beyond 20 words", () => {
    expect(revealStep(21)).toBe(2);
    expect(revealStep(40)).toBe(2);
    expect(revealStep(200)).toBe(10);
  });

  it("treats a negative backlog as none", () => {
    expect(revealStep(-5)).toBe(1);
  });
});

describe("nextRevealCount", () => {
  it("never passes the total", () => {
    expect(nextRevealCount(0, 0)).toBe(0);
    expect(nextRevealCount(4, 5)).toBe(5);
    expect(nextRevealCount(5, 5)).toBe(5);
    expect(nextRevealCount(300, 200)).toBe(200);
  });

  it("reaches the total from any start, always moving forward while behind", () => {
    for (const total of [1, 19, 20, 21, 97, 500]) {
      let shown = 0;
      let ticks = 0;
      while (shown < total) {
        const next = nextRevealCount(shown, total);
        expect(next).toBeGreaterThan(shown);
        shown = next;
        ticks++;
        expect(ticks).toBeLessThan(1000);
      }
      expect(shown).toBe(total);
    }
  });

  it("stays close to a stream at a live model's pace (about one word a tick)", () => {
    let total = 0;
    let shown = 0;
    let worst = 0;
    for (let tick = 0; tick < 400; tick++) {
      total += 1;
      shown = nextRevealCount(shown, total);
      worst = Math.max(worst, total - shown);
    }
    expect(worst).toBeLessThanOrEqual(2);
  });

  it("catches up with a burst of text within a few dozen ticks, back to about 20 words behind", () => {
    let shown = 0;
    const total = 100;
    let ticks = 0;
    while (total - shown > 20) {
      shown = nextRevealCount(shown, total);
      ticks++;
      expect(ticks).toBeLessThan(60);
    }
  });
});

describe("countRevealWords", () => {
  it("counts the words the rendered reply shows, not the markup", () => {
    const blocks = parseTutorText("**Lead** with the result.\n\n- first point here\n- second point");
    // Lead / with / the / result. / first / point / here / second / point
    expect(countRevealWords(blocks)).toBe(9);
  });

  it("ignores tag tokens and list markers", () => {
    expect(countRevealWords(parseTutorText("<question>Which one?</question>"))).toBe(2);
    expect(countRevealWords(parseTutorText("- only item"))).toBe(2);
  });

  it("is zero for an empty reply", () => {
    expect(countRevealWords(parseTutorText(""))).toBe(0);
    expect(countRevealWords(parseTutorText("   \n  "))).toBe(0);
  });
});

describe("isRevealed", () => {
  it("shows words below the cursor only", () => {
    expect(isRevealed(0, 1)).toBe(true);
    expect(isRevealed(1, 1)).toBe(false);
  });
});
