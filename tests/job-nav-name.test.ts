import { describe, expect, it } from "vitest";
import { renameTo, searchJobs, withNameDrafts, type NavJob } from "@/lib/jobNav";

const job = (over: Partial<NavJob> = {}): NavJob => ({
  id: "j1",
  title: "Staff Engineer",
  company: "Acme",
  location: "Remote",
  name: null,
  status: "to_apply",
  updated_at: "2026-01-01T00:00:00Z",
  created_at: "2026-01-01T00:00:00Z",
  ...over,
});

describe("renameTo", () => {
  it("cancels on null even when the job has a name", () => {
    expect(renameTo(job({ name: "Dream job" }), null)).toBeNull();
  });

  it("does nothing when the value is the generated label and no name is saved", () => {
    expect(renameTo(job(), "Acme – Staff Engineer")).toBeNull();
  });

  it("does nothing when the value is the saved name", () => {
    expect(renameTo(job({ name: "Dream job" }), "Dream job")).toBeNull();
    expect(renameTo(job({ name: "Dream job" }), "  Dream job  ")).toBeNull();
  });

  it("clears a saved name when the value is empty or whitespace", () => {
    expect(renameTo(job({ name: "Dream job" }), "")).toEqual({ name: null });
    expect(renameTo(job({ name: "Dream job" }), "   ")).toEqual({ name: null });
  });

  it("does nothing when clearing and no name is saved", () => {
    expect(renameTo(job(), "")).toBeNull();
    expect(renameTo(job({ name: "  " }), "  ")).toBeNull();
  });

  it("trims a new name", () => {
    expect(renameTo(job(), "  Dream job  ")).toEqual({ name: "Dream job" });
  });
});

describe("withNameDrafts", () => {
  it("overlays the draft when the server name differs and keeps the draft", () => {
    const drafts = new Map<string, string | null>([["j1", "Dream job"]]);
    const [row] = withNameDrafts([job({ name: "Old name" })], drafts);
    expect(row.name).toBe("Dream job");
    expect(drafts.get("j1")).toBe("Dream job");
  });

  it("drops the draft once the server name matches it", () => {
    const drafts = new Map<string, string | null>([["j1", "Dream job"]]);
    const [row] = withNameDrafts([job({ name: "Dream job" })], drafts);
    expect(row.name).toBe("Dream job");
    expect(drafts.has("j1")).toBe(false);
  });

  it("overlays a null draft as a null name", () => {
    const drafts = new Map<string, string | null>([["j1", null]]);
    const [row] = withNameDrafts([job({ name: "Old name" })], drafts);
    expect(row.name).toBeNull();
    expect(drafts.has("j1")).toBe(true);
  });

  it("leaves rows without a draft unchanged", () => {
    const list = [job({ id: "j1", name: "A" }), job({ id: "j2", name: "B" })];
    const drafts = new Map<string, string | null>([["j1", "Z"]]);
    const out = withNameDrafts(list, drafts);
    expect(out[1]).toBe(list[1]);
    expect(out[0].name).toBe("Z");
  });
});

describe("searchJobs by name", () => {
  it("finds a job by a word only in its name", () => {
    const jobs = [job({ id: "j1", name: "Dream unicorn" }), job({ id: "j2", title: "Designer", company: "Beta", name: null })];
    expect(searchJobs(jobs, "unicorn").map((j) => j.id)).toEqual(["j1"]);
    expect(searchJobs(jobs, "designer").map((j) => j.id)).toEqual(["j2"]);
  });
});
