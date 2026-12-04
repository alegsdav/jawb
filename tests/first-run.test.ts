import { describe, expect, it } from "vitest";
import type { Job } from "@/lib/types";
import { awaitsFirstAnalysis } from "@/lib/firstRun";

const fresh = { analysis: null, submitted_at: null, description: "Build APIs in Go" };

describe("awaitsFirstAnalysis", () => {
  it("is true for a new job with a posting, an empty analysis and a loaded, non-empty resume", () => {
    expect(awaitsFirstAnalysis(fresh, false, "")).toBe(true);
  });

  it("is true while the resume has not loaded yet", () => {
    expect(awaitsFirstAnalysis(fresh, null, "")).toBe(true);
  });

  it("is false when there is no job", () => {
    expect(awaitsFirstAnalysis(null, false, "")).toBe(false);
  });

  it("is false when the job already has an analysis", () => {
    expect(awaitsFirstAnalysis({ ...fresh, analysis: { fit: 3 } as unknown as Job["analysis"] }, false, "")).toBe(false);
  });

  it("is false when the job was already submitted", () => {
    expect(awaitsFirstAnalysis({ ...fresh, submitted_at: "2026-01-02T00:00:00Z" }, false, "")).toBe(false);
  });

  it("is false when the posting description is blank", () => {
    expect(awaitsFirstAnalysis({ ...fresh, description: "   " }, false, "")).toBe(false);
  });

  it("is false when the first analysis failed", () => {
    expect(awaitsFirstAnalysis(fresh, false, "Analysis failed. Try again.")).toBe(false);
  });

  it("is false when the master resume is empty", () => {
    expect(awaitsFirstAnalysis(fresh, true, "")).toBe(false);
  });
});
