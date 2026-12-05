import { describe, expect, it } from "vitest";
import { dateEndKey, isNewestFirst } from "@/lib/tutor/chronology";

const at = (year: number, monthIndex: number) => year * 12 + monthIndex;

describe("dateEndKey", () => {
  it("reads the end of a range", () => {
    expect(dateEndKey("May 2023 – Aug 2024")).toBe(at(2024, 7));
    expect(dateEndKey("Sept 2020 to Present")).toBe(Number.POSITIVE_INFINITY);
    expect(dateEndKey("Jan. 2021 — Current")).toBe(Number.POSITIVE_INFINITY);
    expect(dateEndKey("09/2021 - 05/2022")).toBe(at(2022, 4));
  });

  it("reads a single date", () => {
    expect(dateEndKey("2022")).toBe(at(2022, 11));
    expect(dateEndKey("Summer 2023")).toBe(at(2023, 7));
    expect(dateEndKey("Expected May 2026")).toBe(at(2026, 4));
  });

  it("reads open-ended words in any case", () => {
    for (const word of ["Present", "current", "NOW", "Ongoing"]) {
      expect(dateEndKey(`2019 – ${word}`)).toBe(Number.POSITIVE_INFINITY);
    }
  });

  it("reads seasons, with winter and fall at the end of the year", () => {
    expect(dateEndKey("Spring 2024")).toBe(at(2024, 4));
    expect(dateEndKey("Fall 2024")).toBe(at(2024, 11));
    expect(dateEndKey("Autumn 2024")).toBe(at(2024, 11));
    expect(dateEndKey("Winter 2024")).toBe(at(2024, 11));
  });

  it("reads month names and abbreviations", () => {
    expect(dateEndKey("March 2022")).toBe(at(2022, 2));
    expect(dateEndKey("Sep. 2020")).toBe(at(2020, 8));
    expect(dateEndKey("Sept 2020")).toBe(at(2020, 8));
    expect(dateEndKey("Dec 2019")).toBe(at(2019, 11));
  });

  it("reads a numeric month and year", () => {
    expect(dateEndKey("05/2022")).toBe(at(2022, 4));
    expect(dateEndKey("13/2022")).toBeNull();
  });

  it("returns null for two-digit years and unreadable text", () => {
    expect(dateEndKey("May 23")).toBeNull();
    expect(dateEndKey("2023 – 24")).toBeNull();
    expect(dateEndKey("lorem ipsum")).toBeNull();
    expect(dateEndKey("")).toBeNull();
    expect(dateEndKey("May")).toBeNull();
  });
});

describe("isNewestFirst", () => {
  it("is true when every key is at least the next one", () => {
    expect(isNewestFirst([3, 2, 1])).toBe(true);
    expect(isNewestFirst([Number.POSITIVE_INFINITY, 5, 5, 1])).toBe(true);
    expect(isNewestFirst([])).toBe(true);
  });

  it("is false when an older key sits above a newer one", () => {
    expect(isNewestFirst([1, 2])).toBe(false);
    expect(isNewestFirst([3, 1, 2])).toBe(false);
  });

  it("ignores keys that are null", () => {
    expect(isNewestFirst([null, 3, null, 2, null])).toBe(true);
    expect(isNewestFirst([2, null, 3])).toBe(false);
    expect(isNewestFirst([null, null])).toBe(true);
  });
});
