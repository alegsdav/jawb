/**
 * Regression for B1/B2: a real resume (Education with "GPA …" and "Relevant Coursework: …", Publications with
 * "Languages & Tools | …") must not mirror those lines as experiences. The fixture follows the structure of the resume
 * that triggered it.
 */
import { describe, expect, it } from "vitest";
import { backfillExperiences, masterEntryIds, runBackfill } from "@/lib/tutor/backfill";
import { paragraph } from "@/lib/doc/model";
import type { DocBlock, DocJSON } from "@/lib/doc/types";
import { withDoc } from "@/lib/resume";
import type { Item, Resume } from "@/lib/types";
import { fakeMemoryStore, seedBullet, seedExperience, seedFact } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";

const p = (id: string, text: string, border = false): DocBlock =>
  paragraph(text, { attrs: { id, ...(border ? { borderBottom: true } : {}) } });
const bullets = (...items: [string, string][]): DocBlock => ({
  type: "bulletList",
  content: items.map(([id, text]) => ({ type: "listItem", content: [paragraph(text, { attrs: { id } })] })),
});

/** The excerpt's structure: name, contact, Education, Experience, Projects, Publications. */
function excerptResume(): Resume {
  const doc: DocJSON = {
    type: "doc",
    content: [
      p("name", "Alexander Davis"),
      p("contact", "Los Gatos, CA • adavis22@ucsc.edu"),
      p("h-edu", "Education", true),
      p("uc", "University of California - Santa Cruz\tSanta Cruz, CA"),
      p("degree", "B.S. Computer Engineering\t2024-Expected June 2028"),
      p("gpa", "GPA 3.85 Dean’s Honors List"),
      p("coursework", "Relevant Coursework: Data structures and Algorithms, Computer Architecture, Discrete Mathematics"),
      p("h-exp", "Experience", true),
      p("ellis", "Ellis Chi, CPA\tJune 2026 - Present"),
      p("ellis-role", "AI Operations Intern\tSaratoga, CA"),
      bullets(["ellis-b1", "Saved the firm 400+ hours of manual labor across 5,000+ financial documents"]),
      p("vsee", "VSee\tJune 2025 - Oct. 2025"),
      p("vsee-role", "Software Engineering Intern\tSunnyvale, CA"),
      bullets(["vsee-b1", "Cut clinical record processing time by 93%"]),
      p("citris", "CITRIS Initiative for Drone Education and Research (CIDER), UC Santa Cruz\tDec. 2024 - June 2025"),
      p("citris-role", "Undergraduate Researcher, UAV Systems\tSanta Cruz, CA"),
      bullets(["citris-b1", "Enabled campus civil engineers to evaluate structural layouts"]),
      p("h-proj", "Projects", true),
      p("card", "CardSniffer\tAug. 2026 - Present"),
      bullets(["card-b1", "Cut median card discovery time from hours to minutes"]),
      p("badminton", "Badminton Queue Website\tFeb. 2026 - Present"),
      bullets(["badminton-b1", "Reclaimed 100+ hours of administrative time"]),
      p("h-pub", "Publications", true),
      p("pub", "A. Davis, A. Chen, M. Chen and J. Davis, \"Viability of Mobile Forms for Population Health Surveys,\" IEEE GHTC, 2023"),
      p("tools", "Languages & Tools | Python · TypeScript/JavaScript · SQL · Bash · Git · Docker · React"),
    ],
  };
  return withDoc({ header: { name: "", contact: "" }, sections: [] }, doc);
}

const PUB = "A. Davis, A. Chen, M. Chen and J. Davis, \"Viability of Mobile Forms for Population Health Surveys,\" IEEE GHTC, 2023";

/** The outline item whose first or second line starts with `text`. */
function itemStarting(master: Resume, text: string): Item {
  const item = master.sections.flatMap((s) => s.items).find((i) => i.title.startsWith(text) || i.subtitle.startsWith(text));
  if (!item) throw new Error(`no item starts with ${text}`);
  return item;
}

describe("B1/B2: a real resume mirrors only its experiences", () => {
  const master = excerptResume();
  const mirrored = backfillExperiences(master, [], []).toCreate.map((e) => ({ kind: e.kind, title: e.title, org: e.org ?? null }));

  it("creates the degree, the jobs, the research role, the projects and the publication, and nothing else", () => {
    expect(mirrored).toEqual([
      { kind: "education", title: "B.S. Computer Engineering", org: "University of California - Santa Cruz" },
      { kind: "work", title: "AI Operations Intern", org: "Ellis Chi, CPA" },
      { kind: "work", title: "Software Engineering Intern", org: "VSee" },
      { kind: "work", title: "Undergraduate Researcher, UAV Systems", org: "CITRIS Initiative for Drone Education and Research (CIDER), UC Santa Cruz" },
      { kind: "project", title: "CardSniffer", org: null },
      { kind: "project", title: "Badminton Queue Website", org: null },
      { kind: "other", title: PUB, org: null },
    ]);
  });

  it("the publication keeps its citation; the Languages & Tools line is not its name", () => {
    expect(mirrored.some((m) => /^Languages/.test(m.title))).toBe(false);
  });

  it("the GPA and coursework entry is not a valid entry for a fact", () => {
    const gpa = itemStarting(master, "GPA");
    expect(masterEntryIds(master).has(gpa.id)).toBe(false);
    expect(masterEntryIds(master).size).toBe(mirrored.length);
  });
});

describe("B1/B2: experiences created by the old bug are cleaned up", () => {
  const master = excerptResume();
  const gpaId = itemStarting(master, "GPA").id;
  const pubId = itemStarting(master, PUB).id;

  it("an experience on a skipped entry with no facts and no bullets is deleted", async () => {
    const { store, state } = fakeMemoryStore();
    seedExperience(state, ME, { kind: "education", title: "Relevant Coursework: Data structures", entry_id: gpaId });
    const result = await runBackfill(store, ME, master);
    expect(result.deleted).toBe(1);
    expect(state.experiences.some((e) => e.entry_id === gpaId)).toBe(false);
  });

  it("an experience on a skipped entry that holds a fact is unlinked, not deleted", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "education", title: "Relevant Coursework: Data structures", entry_id: gpaId });
    seedFact(state, ME, { text: "Knows data structures", source: "manual", experience_id: exp.id });
    const result = await runBackfill(store, ME, master);
    expect(result).toMatchObject({ deleted: 0, unlinked: 1 });
    expect(state.experiences.find((e) => e.id === exp.id)?.entry_id).toBeNull();
  });

  it("an experience on a skipped entry that holds a saved bullet is unlinked, not deleted", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "education", title: "Relevant Coursework: Data structures", entry_id: gpaId });
    seedBullet(state, ME, exp.id, "Built a sorting library");
    const result = await runBackfill(store, ME, master);
    expect(result).toMatchObject({ deleted: 0, unlinked: 1 });
  });

  it("the old publication experience, titled from its Languages line, is set back to the citation", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "other", title: "Languages & Tools | Python · SQL", org: PUB, entry_id: pubId });
    await runBackfill(store, ME, master);
    expect(state.experiences.find((e) => e.id === exp.id)).toMatchObject({ title: PUB, org: null, entry_id: pubId });
  });

  it("a second run changes nothing", async () => {
    const { store, state } = fakeMemoryStore();
    seedExperience(state, ME, { kind: "education", title: "Relevant Coursework: Data structures", entry_id: gpaId });
    await runBackfill(store, ME, master);
    const second = await runBackfill(store, ME, master);
    expect(second).toEqual({ created: 0, unlinked: 0, linked: 0, deleted: 0 });
  });
});

describe("the real excerpt's two layouts: dates and place are read by content", () => {
  // Title line "Org<TAB>Dates" over "Role<TAB>Location" (the jobs, the research role), and "Org<TAB>Location" over
  // "Role<TAB>Dates" (the degree). The projects have one line: its dates, and no place.
  const rows = new Map(backfillExperiences(excerptResume(), [], []).toCreate.map((e) => [e.entry_id, e] as const));

  it.each([
    ["ellis", "June 2026 - Present", "Saratoga, CA"],
    ["vsee", "June 2025 - Oct. 2025", "Sunnyvale, CA"],
    ["citris", "Dec. 2024 - June 2025", "Santa Cruz, CA"],
    ["uc", "2024-Expected June 2028", "Santa Cruz, CA"],
    ["card", "Aug. 2026 - Present", null],
    ["badminton", "Feb. 2026 - Present", null],
  ])("%s: dates %j, location %j", (id, dates, location) => {
    expect(rows.get(id)).toMatchObject({ dates, location });
  });
});
