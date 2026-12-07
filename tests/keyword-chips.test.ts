import { describe, expect, it } from "vitest";
import { keywordStatus } from "@/lib/keywordStatus";

describe("keywordStatus", () => {
  it("returns an empty list for no terms", () => {
    expect(keywordStatus([], ["anything"])).toEqual([]);
  });

  it("drops case-insensitive duplicates and keeps the first spelling", () => {
    const items = keywordStatus(["SQL", "Python", "sql", "Python"], ["python and sql"]);
    expect(items.map((i) => i.keyword)).toEqual(["SQL", "Python"]);
  });

  it("marks terms found in the text", () => {
    const items = keywordStatus(["Python", "Kubernetes"], ["Built services in Python"]);
    expect(items).toEqual([
      { keyword: "Kubernetes", found: false },
      { keyword: "Python", found: true },
    ]);
  });

  it("lists missing terms first and keeps the original order within each group", () => {
    const items = keywordStatus(["A", "B", "C", "D"], ["B and D"]);
    expect(items.map((i) => [i.keyword, i.found])).toEqual([
      ["A", false],
      ["C", false],
      ["B", true],
      ["D", true],
    ]);
  });

  it("treats a term with only whitespace as absent", () => {
    expect(keywordStatus(["  ", "Go"], ["Go"])).toEqual([{ keyword: "Go", found: true }]);
  });

  it("matches a term within one field, like the tutor's missing list", () => {
    const items = keywordStatus(["Google Cloud", "Tableau"], ["Shipped dashboards on Google", "Cloud costs fell; built in Tableau"]);
    expect(items).toEqual([
      { keyword: "Google Cloud", found: false },
      { keyword: "Tableau", found: true },
    ]);
  });
});
