import { describe, expect, it } from "vitest";
import { tooltipPosition } from "@/components/ui/tooltipPosition";

describe("tooltipPosition", () => {
  it("sits 6px below the button, centred on its width", () => {
    expect(tooltipPosition({ bottom: 40, left: 100, width: 28 })).toEqual({ top: 46, left: 114 });
  });

  it("follows the button when it is at the origin", () => {
    expect(tooltipPosition({ bottom: 0, left: 0, width: 0 })).toEqual({ top: 6, left: 0 });
  });
});
