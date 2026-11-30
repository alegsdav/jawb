import { describe, expect, it } from "vitest";
import { placeholderizeNumbers, unbackedNumbers } from "@/lib/tutor/numbers";

describe("unbackedNumbers: what counts as backed", () => {
  it("a number in a cited fact backs it", () => {
    expect(unbackedNumbers("Cut costs 30%", ["Cut costs 30%"])).toEqual([]);
  });

  it("a number in the target bullet's own text backs it", () => {
    expect(unbackedNumbers("Served 200 users", ["Served 200 users a week"])).toEqual([]);
  });

  it("a number in neither the facts nor the bullet is unbacked", () => {
    expect(unbackedNumbers("Served 200 users", ["Served 40 students"])).toEqual(["200"]);
  });

  it("a placeholder is labeled, so its contents never count", () => {
    expect(unbackedNumbers("Served [N] users", [])).toEqual([]);
  });

  it("commas do not change a value: 2,000 is backed by 2000", () => {
    expect(unbackedNumbers("Served 2,000 users", ["Served 2000 users"])).toEqual([]);
  });
});

describe("unbackedNumbers: no number is special", () => {
  it("a year is a claim like any other", () => {
    expect(unbackedNumbers("Joined in 2025", [])).toEqual(["2025"]);
    expect(unbackedNumbers("Founded in 1950", [])).toEqual(["1950"]);
  });

  it("a date token's numbers are claims too (accepted trade-off)", () => {
    expect(unbackedNumbers("Started Jan 2025", [])).toEqual(["2025"]);
    expect(unbackedNumbers("Summer 2026 cohort", [])).toEqual(["2026"]);
    expect(unbackedNumbers("2024–2025", [])).toEqual(["2024", "2025"]);
  });

  it("a year backed by a cited fact is kept", () => {
    expect(unbackedNumbers("Interned Summer 2025", ["Interned Summer 2025"])).toEqual([]);
  });

  it("a comma-grouped number is a count, even when its value is a year", () => {
    expect(unbackedNumbers("Served 2,000 users", [])).toEqual(["2000"]);
  });

  it("an invented '200 users' with no backing is unbacked", () => {
    expect(unbackedNumbers("Served 200 users a week", ["Helped at the desk"])).toEqual(["200"]);
  });

  it("an invented percentage with no backing is unbacked", () => {
    expect(unbackedNumbers("Cut costs 40%", ["Cut costs"])).toEqual(["40"]);
  });
});

describe("placeholderizeNumbers", () => {
  it("replaces an unbacked count with a labelled placeholder that keeps its noun", () => {
    expect(placeholderizeNumbers("Served 200 users a week", [])).toEqual({
      text: "Served [# users — strong: 200] a week",
      replaced: ["200"],
    });
  });

  it("replaces an unbacked percentage and an unbacked dollar amount, as written", () => {
    expect(placeholderizeNumbers("Cut costs 40% and saved $500", []).text).toBe("Cut costs [#% — strong: 40%] and saved [# — strong: $500]");
  });

  it("leaves backed numbers and placeholders alone, and placeholderizes the rest", () => {
    const text = "Resolved 15 tickets in Summer 2026, since 2024–2025, [N] more, and 200 users";
    const out = placeholderizeNumbers(text, ["Resolved 15 tickets"]);
    expect(out.text).toBe(
      "Resolved 15 tickets in Summer [# — strong: 2026], since [# — strong: 2024]–[# — strong: 2025], [N] more, and [# users — strong: 200]",
    );
    expect(out.replaced).toEqual(["2026", "2024", "2025", "200"]);
  });
});
