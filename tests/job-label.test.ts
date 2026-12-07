import { describe, expect, it } from "vitest";
import { jobLabel, jobName } from "@/lib/jobLabel";

describe("jobLabel", () => {
  it("joins company and role with an en dash", () => {
    expect(jobLabel({ company: "Acme", title: "Staff Engineer" })).toBe("Acme – Staff Engineer");
    expect(jobLabel({ company: "Acme", title: "Staff Engineer" })).toContain("–");
  });

  it("shows the role alone when the company is empty", () => {
    expect(jobLabel({ company: "", title: "Staff Engineer" })).toBe("Staff Engineer");
    expect(jobLabel({ company: "   ", title: "Staff Engineer" })).toBe("Staff Engineer");
  });

  it("says Untitled role when the role is empty", () => {
    expect(jobLabel({ company: "Acme", title: "" })).toBe("Acme – Untitled role");
    expect(jobLabel({ company: "Acme", title: "  " })).toBe("Acme – Untitled role");
  });

  it("says Untitled role when both are empty", () => {
    expect(jobLabel({ company: "", title: "" })).toBe("Untitled role");
    expect(jobLabel({ company: " ", title: " " })).toBe("Untitled role");
  });

  it("trims both parts", () => {
    expect(jobLabel({ company: "  Acme  ", title: "  Designer " })).toBe("Acme – Designer");
  });
});

describe("jobName", () => {
  const job = { company: "Acme", title: "Staff Engineer" };

  it("shows the name when one is set", () => {
    expect(jobName({ ...job, name: "Dream job" })).toBe("Dream job");
  });

  it("trims the name", () => {
    expect(jobName({ ...job, name: "  Dream job  " })).toBe("Dream job");
  });

  it("falls back to the generated label when the name is blank or whitespace", () => {
    expect(jobName({ ...job, name: "" })).toBe("Acme – Staff Engineer");
    expect(jobName({ ...job, name: "   " })).toBe("Acme – Staff Engineer");
  });

  it("falls back to the generated label when the name is null or missing", () => {
    expect(jobName({ ...job, name: null })).toBe("Acme – Staff Engineer");
    expect(jobName(job)).toBe("Acme – Staff Engineer");
  });

  it("falls back to Untitled role when there is no name and no company or role", () => {
    expect(jobName({ company: "", title: "", name: null })).toBe("Untitled role");
  });
});
