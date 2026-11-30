import { describe, expect, it } from "vitest";
import {
  clampHeight, composerOffset, firstLine, nearestSnap, scrollDeltaToClear, sheetHeights, snapFromDrag,
} from "@/components/tutor/sheetMath";

const H = sheetHeights(844);

describe("sheetHeights", () => {
  it("peek is the handle bar, half is half the viewport, full stops below the header and above the tab bar", () => {
    expect(H.peek).toBe(64);
    expect(H.half).toBe(422);
    expect(H.full).toBe(720); // 844 - 124 is below 92% (776)
    expect(sheetHeights(1000).full).toBe(876); // 1000 - 124 is below 92% (920)
  });

  it("keeps the snaps ordered on a short viewport", () => {
    const s = sheetHeights(400);
    expect(s.peek).toBeLessThan(s.half);
    expect(s.half).toBeLessThanOrEqual(s.full);
  });
});

describe("snapFromDrag", () => {
  it("settles on the nearest snap for a slow drag", () => {
    expect(snapFromDrag(100, 0, H)).toBe("peek");
    expect(snapFromDrag(300, 0.1, H)).toBe("half");
    expect(snapFromDrag(650, -0.2, H)).toBe("full");
  });

  it("moves one snap in the direction of a flick, whatever the position", () => {
    expect(snapFromDrag(70, 1.2, H)).toBe("half"); // flick up from peek
    expect(snapFromDrag(410, 1.2, H)).toBe("full"); // flick up from half
    expect(snapFromDrag(430, -1.2, H)).toBe("peek"); // flick down from half
    expect(snapFromDrag(720, 2, H)).toBe("full"); // already full: stays
    expect(snapFromDrag(60, -2, H)).toBe("peek"); // already peek: stays
  });

  it("ignores velocity just under the flick threshold", () => {
    expect(snapFromDrag(70, 0.39, H)).toBe("peek");
  });

  it("nearestSnap and clampHeight agree with the heights", () => {
    expect(nearestSnap(200, H)).toBe("peek");
    expect(clampHeight(900, H)).toBe(H.full);
    expect(clampHeight(10, H)).toBe(H.peek);
    expect(clampHeight(500, H)).toBe(500);
  });
});

describe("composerOffset", () => {
  it("lifts the composer by the keyboard's height", () => {
    expect(composerOffset(844, 544, 0)).toBe(300);
  });

  it("accounts for a scrolled visual viewport", () => {
    expect(composerOffset(844, 500, 100)).toBe(244);
  });

  it("is zero with no keyboard", () => {
    expect(composerOffset(844, 844, 0)).toBe(0);
  });

  it("treats browser chrome under the threshold as no keyboard", () => {
    expect(composerOffset(844, 790, 0)).toBe(0);
  });

  it("never goes negative", () => {
    expect(composerOffset(600, 700, 50)).toBe(0);
  });
});

describe("scrollDeltaToClear", () => {
  it("scrolls up a bullet that sits under the sheet", () => {
    expect(scrollDeltaToClear({ top: 480, bottom: 520 }, 56, 400, 16)).toBe(136);
  });

  it("scrolls down a bullet that is above the header", () => {
    expect(scrollDeltaToClear({ top: 40, bottom: 70 }, 56, 400, 8)).toBe(-24);
  });

  it("does nothing when the bullet is clear of both edges", () => {
    expect(scrollDeltaToClear({ top: 150, bottom: 190 }, 56, 400, 16)).toBe(0);
  });
});

describe("firstLine", () => {
  it("returns the first non-empty line without markup", () => {
    expect(firstLine("\n\n**Tighten** this bullet\nmore")).toBe("Tighten this bullet");
    expect(firstLine("- a list item")).toBe("a list item");
  });

  it("is null for empty text", () => {
    expect(firstLine("  \n ")).toBeNull();
  });
});
