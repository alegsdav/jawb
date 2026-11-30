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
});

describe("unbackedNumbers: years and date tokens are never claims", () => {
  it("a 4-digit year from 1950 to 2100 is exempt", () => {
    expect(unbackedNumbers("Joined in 2025", [])).toEqual([]);
    expect(unbackedNumbers("Founded in 1950", [])).toEqual([]);
    expect(unbackedNumbers("Expected in 2100", [])).toEqual([]);
  });

  it("a 4-digit number outside 1950 to 2100 is a claim", () => {
    expect(unbackedNumbers("Served 1800 users", [])).toEqual(["1800"]);
    expect(unbackedNumbers("Served 2101 users", [])).toEqual(["2101"]);
  });

  it("a comma-grouped number is a count, even when its value is a year", () => {
    expect(unbackedNumbers("Served 2,000 users", [])).toEqual(["2000"]);
  });

  it("a month with a year is a date token", () => {
    expect(unbackedNumbers("Started Jan 2025", [])).toEqual([]);
    expect(unbackedNumbers("Started Sept. 2025", [])).toEqual([]);
  });

  it("a season with a year is a date token", () => {
    expect(unbackedNumbers("Summer 2026 cohort", [])).toEqual([]);
  });

  it("a year range is a date token, with a dash or an en dash, and 'Present' as the end", () => {
    expect(unbackedNumbers("2024–2025", [])).toEqual([]);
    expect(unbackedNumbers("2024-2025", [])).toEqual([]);
    expect(unbackedNumbers("2023 – Present", [])).toEqual([]);
  });

  it("a number that merely sits near a date is still a claim", () => {
    expect(unbackedNumbers("Summer 2026 with 200 users", [])).toEqual(["200"]);
  });
});

describe("unbackedNumbers: negative cases stay placeholders", () => {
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
    expect(placeholderizeNumbers("Cut costs 40% and saved $500", []).text).toBe("Cut costs [# — strong: 40%] and saved [# — strong: $500]");
  });

  it("leaves backed numbers, years, date tokens and placeholders alone", () => {
    const text = "Resolved 15 tickets in Summer 2026, since 2024–2025, [N] more, and 200 users";
    const out = placeholderizeNumbers(text, ["Resolved 15 tickets"]);
    expect(out.text).toBe("Resolved 15 tickets in Summer 2026, since 2024–2025, [N] more, and [# users — strong: 200]");
    expect(out.replaced).toEqual(["200"]);
  });
});
