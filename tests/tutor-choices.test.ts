import { describe, expect, it } from "vitest";
import {
  buildChoiceRow,
  coarseContext,
  createWindowLimiter,
  knownNamesFrom,
  roleCategoryOf,
  scrubExample,
  skillTags,
} from "@/lib/tutor/choices";
import { ChoiceRequestSchema } from "@/lib/tutor/api-contract";

describe("scrubExample", () => {
  it("keeps a bullet with no identifying content as it is", () => {
    expect(scrubExample("Led the migration of billing jobs to a queue")).toBe("Led the migration of billing jobs to a queue");
  });

  it("turns every number into # and keeps the rest of the shape", () => {
    expect(scrubExample("Led a team of 6 engineers and cut load time by 40%, saving $12,000 in 2019")).toBe(
      "Led a team of # engineers and cut load time by #%, saving $# in #",
    );
    expect(scrubExample("Grew sign-ups 3x across 2 regions")).toBe("Grew sign-ups #x across # regions");
  });

  it("redacts the student's own names, in any case, longest first", () => {
    expect(scrubExample("Grew Acme Corp revenue with acme's partners", ["Acme Corp", "Acme"])).toBe(
      "Grew <name> revenue with <name>'s partners",
    );
  });

  it("does not redact a known name that is only part of a longer word", () => {
    expect(scrubExample("Built Acmetools for the team", ["Acme"])).toBe("Built Acmetools for the team");
  });

  it("redacts a company named by its suffix (Inc, Ltd, Corp) and a school named by 'University of'", () => {
    expect(scrubExample("Mentored 4 analysts at Hooli Ltd.")).toBe("Mentored # analysts at <name>.");
    expect(scrubExample("Studied at University of Leeds, graduated 2019")).toBe("Studied at <name>, graduated #");
  });

  it("redacts runs of capitalised words (a company or a person), but keeps a sentence-initial verb", () => {
    expect(scrubExample("Designed Globex Payments onboarding for 12 regions")).toBe("Designed <name> onboarding for # regions");
    expect(scrubExample("Worked with Jane Doe on hiring")).toBe("Worked with <name> on hiring");
  });

  it("keeps ordinary two-word skill terms", () => {
    expect(scrubExample("Built a Machine Learning model that cut churn by 15%")).toBe(
      "Built a Machine Learning model that cut churn by #%",
    );
  });

  it("redacts emails, web links and @handles", () => {
    expect(scrubExample("Contact jane.doe@example.com for the portfolio")).toBe("Contact <email> for the portfolio");
    expect(scrubExample("Portfolio at https://janedoe.dev shows 5 projects")).toBe("Portfolio at <url> shows # projects");
    expect(scrubExample("Reach me @janedoe42 about the role")).toBe("Reach me <handle> about the role");
  });

  it("redacts a student's location that appears in their memory", () => {
    expect(scrubExample("Ran Monday standups in Lisbon for 8 people", ["Lisbon"])).toBe(
      "Ran Monday standups in <name> for # people",
    );
  });
});

describe("buildChoiceRow", () => {
  it("scrubs every shown bullet with the student's names and keeps the pick index", () => {
    const row = buildChoiceRow({
      shown: ["Grew Acme revenue 40%", "Led 6 engineers at Acme Corp", "Shipped the billing rewrite"],
      picked: 2,
      context: { experience_kind: "work", role_category: "SWE", skills: ["Python", "Acme"] },
      knownNames: ["Acme", "Acme Corp"],
    });
    expect(row).toEqual({
      shown: ["Grew <name> revenue #%", "Led # engineers at <name>", "Shipped the billing rewrite"],
      picked: 2,
      context: { experience_kind: "work", role_category: "swe", skills: ["python"] },
    });
  });

  it("never adds fields the caller did not give (no user id, no timestamps)", () => {
    const row = buildChoiceRow({ shown: ["a", "b"], picked: 0, context: {} });
    expect(Object.keys(row).sort()).toEqual(["context", "picked", "shown"]);
    expect(row.context).toEqual({});
  });
});

describe("roleCategoryOf", () => {
  it("maps goals to the fixed set, first matching goal wins", () => {
    expect(roleCategoryOf(["Backend software engineer"])).toBe("swe");
    expect(roleCategoryOf(["Data analyst"])).toBe("data");
    expect(roleCategoryOf(["UX designer", "software engineer"])).toBe("design");
    expect(roleCategoryOf(["Product manager"])).toBe("product");
    expect(roleCategoryOf(["PhD research scientist"])).toBe("research");
    expect(roleCategoryOf(["Marketing lead"])).toBe("business");
    expect(roleCategoryOf(["Something else entirely"])).toBe("other");
    expect(roleCategoryOf([])).toBe("other");
  });
});

describe("skillTags", () => {
  it("lowercases, dedupes, caps at five, and drops tags that name something", () => {
    expect(skillTags(["Python", "python", "SQL", "Acme Corp", "Excel 2019", "Docker", "Git", "Figma", "Jest"], ["Acme Corp"])).toEqual([
      "python",
      "sql",
      "docker",
      "git",
      "figma",
    ]);
  });

  it("drops a tag over 40 characters", () => {
    expect(skillTags(["x".repeat(41), "react"])).toEqual(["react"]);
  });
});

describe("coarseContext", () => {
  it("builds context from the experience kind and the profile, with no names", () => {
    expect(
      coarseContext({ kind: "project" }, { goals: ["data analyst"], skills: ["SQL", "Tableau"] }, ["Tableau"]),
    ).toEqual({ experience_kind: "project", role_category: "data", skills: ["sql"] });
  });

  it("omits the experience kind when there is no experience", () => {
    expect(coarseContext(null, { goals: [], skills: [] })).toEqual({ role_category: "other", skills: [] });
  });
});

describe("knownNamesFrom", () => {
  it("collects organisations, titles, locations and the resume header, without duplicates", () => {
    const names = knownNamesFrom({
      experiences: [{ org: "Globex", title: "Analyst", location: "Lisbon" }],
      master: {
        header: { name: "Jane Doe", contact: "Lisbon | jane@example.com" },
        sections: [{ items: [{ title: "Globex", subtitle: "Analyst", location: "Lisbon" }] }],
      },
    });
    expect(names).toEqual(expect.arrayContaining(["Globex", "Analyst", "Lisbon", "Jane Doe", "jane@example.com"]));
    expect(names.filter((n) => n === "Lisbon")).toHaveLength(1);
  });
});

describe("createWindowLimiter", () => {
  it("allows the first max events per key in the window, then refuses until it slides", () => {
    let t = 0;
    const limit = createWindowLimiter(2, 1000, () => t);
    expect(limit.take("u1")).toBe(true);
    expect(limit.take("u1")).toBe(true);
    expect(limit.take("u1")).toBe(false);
    expect(limit.take("u2")).toBe(true);
    t = 1000;
    expect(limit.take("u1")).toBe(true);
  });
});

describe("ChoiceRequestSchema", () => {
  it("rejects a picked index outside shown", () => {
    expect(ChoiceRequestSchema.safeParse({ shown: ["a", "b"], picked: 2, context: {} }).success).toBe(false);
    expect(ChoiceRequestSchema.safeParse({ shown: ["a", "b"], picked: 1, context: {} }).success).toBe(true);
  });
});
