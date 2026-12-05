import { describe, expect, it } from "vitest";
import { factPillLabel, PILL_TEXT_CHARS } from "@/lib/tutor/factPill";

const NOV_20 = "2026-11-20T15:00:00.000Z";

describe("factPillLabel: two facts from one day read differently", () => {
  it("shows the source, the date and the fact text", () => {
    expect(factPillLabel({ text: "Cut build time by 40%", source: "manual", created_at: NOV_20 })).toBe(
      "From what you said · Nov 20: “Cut build time by 40%”",
    );
  });

  it("gives two different facts from the same day different labels", () => {
    const a = factPillLabel({ text: "Mentored 3 interns", source: "manual", created_at: NOV_20 });
    const b = factPillLabel({ text: "Led the Tuesday on-call rota", source: "manual", created_at: NOV_20 });
    expect(a).not.toBe(b);
  });

  it("truncates a long fact to about 40 characters with an ellipsis", () => {
    const text = "Reduced p95 checkout latency from 1.2 seconds down to 300 milliseconds across all regions";
    const label = factPillLabel({ text, source: "manual", created_at: NOV_20 });
    const shown = label.slice(label.indexOf("“") + 1, -1);
    expect(shown.endsWith("…")).toBe(true);
    expect(shown.slice(0, -1)).toBe(text.slice(0, PILL_TEXT_CHARS).trimEnd());
    expect(shown.length).toBeLessThanOrEqual(PILL_TEXT_CHARS + 1);
  });

  it("does not add an ellipsis to a short fact", () => {
    expect(factPillLabel({ text: "Dean's List", source: "manual", created_at: NOV_20 })).not.toMatch(/…/);
  });

  it("collapses whitespace in the fact text", () => {
    expect(factPillLabel({ text: "Ran\n  the   weekly\tdemo", source: "manual", created_at: NOV_20 })).toMatch(/“Ran the weekly demo”$/);
  });

  it("labels a resume-sourced fact as from the resume", () => {
    expect(factPillLabel({ text: "Built a parser", source: "resume", created_at: NOV_20 })).toBe("From your resume · Nov 20: “Built a parser”");
  });

  it("names the document a material fact came from", () => {
    expect(
      factPillLabel({ text: "Cut ETL time by 40%", source: "material", source_label: "Spring review", created_at: NOV_20 }),
    ).toBe("From Spring review · Nov 20: “Cut ETL time by 40%”");
  });

  it("says 'From a document' for a material fact with no label", () => {
    expect(factPillLabel({ text: "Led a team", source: "material", source_label: null })).toBe("From a document: “Led a team”");
  });

  it("falls back to the source alone when the fact is unknown", () => {
    expect(factPillLabel(undefined)).toBe("From what you said");
  });

  it("omits the text when it is blank", () => {
    expect(factPillLabel({ text: "   ", source: "manual", created_at: NOV_20 })).toBe("From what you said · Nov 20");
  });
});
