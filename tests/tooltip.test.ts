import { describe, expect, it } from "vitest";
import { tooltipPosition } from "@/components/ui/tooltipPosition";

describe("tooltipPosition", () => {
  it("sits 6px below the button, centred on its width", () => {
    expect(tooltipPosition({ bottom: 40, left: 100, width: 28 }, 60, 1000)).toEqual({ top: 46, left: 114 });
  });

  it("clamps to the left edge, keeping an 8px gap", () => {
    expect(tooltipPosition({ bottom: 40, left: 0, width: 28 }, 60, 1000)).toEqual({ top: 46, left: 38 });
  });

  it("clamps to the right edge, keeping an 8px gap", () => {
    expect(tooltipPosition({ bottom: 40, left: 980, width: 28 }, 60, 1000)).toEqual({ top: 46, left: 962 });
  });

  it("centres a bubble that is wider than the viewport minus its gaps", () => {
    expect(tooltipPosition({ bottom: 40, left: 10, width: 28 }, 1200, 1000)).toEqual({ top: 46, left: 500 });
  });
});
