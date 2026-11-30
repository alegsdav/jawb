import { describe, expect, it } from "vitest";
import { buildDoc, flattenDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import { emptyResume, resumeDoc, withDoc } from "@/lib/resume";
import type { Fact, Resume } from "@/lib/types";
import { buildTree, type ExperienceNode, type FolderNode, type TreeNode } from "@/lib/tutor/aboutMeTree";
import { FIXTURE_MEMORY } from "@/lib/tutor/fixtures";
import type { Experience, Memory, SavedBullet } from "@/lib/tutor/types";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const plain = (id: string, text: string): FlatEntry => ({ node: paragraph(text, { attrs: { id } }), listType: null, depth: 0, bullet: false });
const heading = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id, borderBottom: true } }), listType: null, depth: 0, bullet: false,
});
const bullet = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: "bulletList", depth: 1, bullet: true,
});

/**
 * A master with a header, an experience with bullets, an entry with no experience yet, an education entry with its GPA
 * and coursework label lines, and a skills section. The headings are the three `sec*` ids.
 */
const MASTER: Resume = withDoc(
  emptyResume(),
  buildDoc([
    plain("hdrname1", "Maya Okafor"),
    plain("hdrcont1", "Seattle, WA • maya@example.com"),
    heading("secexper", "EXPERIENCE"),
    plain("entlumen", "Lumen Analytics\tSeattle, WA"),
    plain("rolelumn", "Software Engineering Intern\tJun 2025 – Aug 2025"),
    bullet("bulletl1", "Built a data-quality checker in Python"),
    bullet("bulletl2", "Sped up the nightly ETL job"),
    plain("entcampu", "Campus IT Help Desk\tSeattle, WA"),
    plain("rolecamp", "Student Technician\tSep 2023 – Present"),
    bullet("bulletc1", "Resolved 15 tickets a week"),
    heading("seceduc1", "EDUCATION"),
    plain("entuwedu", "University of Washington\tSeattle, WA"),
    plain("roleuwed", "B.S. Computer Science\tExpected June 2027"),
    plain("gpaline1", "GPA 3.85 Dean's Honors List"),
    plain("coursew1", "Relevant Coursework: Algorithms, Databases"),
    heading("secskill", "SKILLS"),
    plain("skilltl1", "Languages & Tools: Python, SQL, React"),
  ]),
) as Resume;

const exp = (over: Partial<Experience> & Pick<Experience, "id" | "kind" | "title">): Experience => ({
  org: null, dates: null, location: null, entry_id: null,
  created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  ...over,
});

const fact = (id: string, text: string, over: Partial<Fact> = {}): Fact => ({
  id, text, source: "manual", active: true, resume_id: null, bullet_id: null, entry_id: null,
  experience_id: null, message_id: null, created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  ...over,
});

const EXPERIENCES: Experience[] = [
  exp({ id: "lumen", kind: "work", title: "Software Engineering Intern", org: "Lumen Analytics", entry_id: "entlumen" }),
  exp({ id: "uw", kind: "education", title: "B.S. Computer Science", org: "University of Washington", entry_id: "entuwedu" }),
];

const SAVED: SavedBullet[] = [{ id: "sb1", experience_id: "lumen", text: "Saved idea", created_at: "2026-11-02T00:00:00.000Z" }];

const memory = (over: Partial<Memory> = {}): Memory => ({
  ...FIXTURE_MEMORY,
  profile: { ...FIXTURE_MEMORY.profile, skills: ["Python"] },
  experiences: EXPERIENCES,
  facts: [],
  saved_bullets: SAVED,
  ...over,
});

const walk = (nodes: TreeNode[]): TreeNode[] =>
  nodes.flatMap((n) => (n.type === "folder" || n.type === "experience" ? [n, ...walk(n.children)] : [n]));

const folder = (nodes: TreeNode[], id: string): FolderNode | undefined =>
  walk(nodes).find((n): n is FolderNode => n.type === "folder" && n.id === id);

const experience = (nodes: TreeNode[], id: string): ExperienceNode | undefined =>
  walk(nodes).find((n): n is ExperienceNode => n.type === "experience" && n.experience.id === id);

/** The text of each resume line directly under a node, in order. */
const lineTexts = (node: { children: TreeNode[] } | undefined) =>
  (node?.children ?? []).flatMap((c) => (c.type === "resume-line" ? [c.text] : []));

describe("buildTree with the live master: every line once", () => {
  it("shows every non-empty line of the master exactly once (section headings are the folders)", () => {
    const shown = walk(buildTree(memory(), NOW, MASTER)).flatMap((n) =>
      n.type === "resume-line" ? [n.lineId] : n.type === "experience" && n.experience.entry_id ? [n.experience.entry_id] : [],
    );
    const headings = new Set(["secexper", "seceduc1", "secskill"]);
    const expected = flattenDoc(resumeDoc(MASTER))
      .filter((p) => p.text.trim() && !headings.has(p.id))
      .map((p) => p.id);
    expect([...shown].sort()).toEqual([...expected].sort());
  });

  it("with no master, no resume line is shown", () => {
    const tree = buildTree(memory(), NOW);
    expect(walk(tree).some((n) => n.type === "resume-line")).toBe(false);
    expect(folder(tree, "contact")).toBeUndefined();
  });
});

describe("buildTree with the live master: where lines go", () => {
  it("lists the entry's detail line and bullets first, under its experience, badged as resume rows", () => {
    const lumen = experience(buildTree(memory(), NOW, MASTER), "lumen");
    expect(lumen?.children.slice(0, 3).map((c) => c.type)).toEqual(["resume-line", "resume-line", "resume-line"]);
    expect(lineTexts(lumen)).toEqual([
      "Software Engineering Intern\tJun 2025 – Aug 2025",
      "Built a data-quality checker in Python",
      "Sped up the nightly ETL job",
    ]);
  });

  it("gives each resume line its paragraph id, and says which entry and experience it belongs to", () => {
    const lumen = experience(buildTree(memory(), NOW, MASTER), "lumen");
    const rows = (lumen?.children ?? []).flatMap((c) => (c.type === "resume-line" ? [c] : []));
    expect(rows[1]).toMatchObject({ lineId: "bulletl1", isBullet: true, entry_id: "entlumen", experience_id: "lumen" });
    expect(rows[0]).toMatchObject({ lineId: "rolelumn", isBullet: false, entry_id: "entlumen", experience_id: "lumen" });
  });

  it("shows an entry with no experience yet under its section's folder, with its lines", () => {
    const work = folder(buildTree(memory(), NOW, MASTER), "work");
    const direct = (work?.children ?? []).flatMap((c) => (c.type === "resume-line" ? [c.text] : []));
    expect(direct).toEqual([
      "Campus IT Help Desk\tSeattle, WA",
      "Student Technician\tSep 2023 – Present",
      "Resolved 15 tickets a week",
    ]);
  });

  it("puts a label line (GPA, coursework) under the education entry it follows", () => {
    const uw = experience(buildTree(memory(), NOW, MASTER), "uw");
    expect(lineTexts(uw)).toEqual([
      "B.S. Computer Science\tExpected June 2027",
      "GPA 3.85 Dean's Honors List",
      "Relevant Coursework: Algorithms, Databases",
    ]);
  });

  it("puts the header under a Contact folder", () => {
    const contact = folder(buildTree(memory(), NOW, MASTER), "contact");
    expect(contact?.children.map((c) => (c.type === "resume-line" ? c.text : ""))).toEqual([
      "Maya Okafor",
      "Seattle, WA • maya@example.com",
    ]);
    expect(contact?.label).toBe("Contact");
  });

  it("puts a skills or tools line under Skills, before the profile's skills", () => {
    const skills = folder(buildTree(memory(), NOW, MASTER), "skills");
    expect(skills?.children.map((c) => c.type)).toEqual(["resume-line", "list-item"]);
    expect(skills?.children[0]).toMatchObject({ type: "resume-line", text: "Languages & Tools: Python, SQL, React" });
    expect(skills?.count).toBe(2);
  });
});

describe("buildTree with the live master: mirrors and order", () => {
  it("shows a fact that copies a resume bullet as that bullet only", () => {
    const copy = fact("copy", "Built a data-quality checker in Python", { bullet_id: "bulletl1", experience_id: "lumen" });
    const textCopy = fact("textcopy", "Sped up the nightly ETL job", { source: "tutor" });
    const tree = buildTree(memory({ facts: [copy, textCopy] }), NOW, MASTER);
    const factRows = walk(tree).filter((n) => n.type === "fact");
    expect(factRows).toEqual([]);
    expect(lineTexts(experience(tree, "lumen"))).toContain("Built a data-quality checker in Python");
  });

  it("keeps a bullet-linked fact whose bullet is no longer on the master", () => {
    const stale = fact("stale", "An old line", { bullet_id: "bulletgone", experience_id: "lumen" });
    const tree = buildTree(memory({ facts: [stale] }), NOW, MASTER);
    expect(walk(tree).filter((n) => n.type === "fact").map((n) => (n.type === "fact" ? n.fact.id : ""))).toEqual(["stale"]);
  });

  it("lists facts after the resume lines and before the saved bullets", () => {
    const plainFact = fact("plain", "Knows Python", { experience_id: "lumen" });
    const tree = buildTree(memory({ facts: [plainFact] }), NOW, MASTER);
    const lumen = experience(tree, "lumen");
    expect(lumen?.children.map((c) => c.type)).toEqual(["resume-line", "resume-line", "resume-line", "fact", "bullet"]);
    expect(lumen?.count).toBe(5);
  });

  it("counts the lines and facts of an experience in its folder count", () => {
    const tree = buildTree(memory(), NOW, MASTER);
    expect(experience(tree, "lumen")?.count).toBe(4);
  });
});
