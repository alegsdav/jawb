import { describe, expect, it } from "vitest";
import { buildDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import { emptyResume, withDoc } from "@/lib/resume";
import type { Fact, Resume } from "@/lib/types";
import { buildTree, type TreeNode } from "@/lib/tutor/aboutMeTree";
import type { Experience, Memory } from "@/lib/tutor/types";

// Regression: Education detail lines (GPA, Relevant Coursework) were shown twice in About Me: once as "On resume"
// rows of the entry, and again as fact rows when a saved fact copied the line. Every master line shows exactly once.

const NOW = new Date("2026-11-30T12:00:00.000Z");
const plain = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: null, depth: 0, bullet: false,
});
const heading = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id, borderBottom: true } }), listType: null, depth: 0, bullet: false,
});

const GPA = "GPA 3.85 Dean's Honors List";
const COURSEWORK = "Relevant Coursework: Data structures and Algorithms, Computer Architecture, Discrete Mathematics, Probability Theory";
const ENTRY = "University of California - Santa Cruz | Santa Cruz, CA";
const SUBTITLE = "B.S. Computer Engineering | 2024-Expected June 2028";

/** The resume's Education section, shaped like the real one. */
const MASTER: Resume = withDoc(
  emptyResume(),
  buildDoc([
    plain("hdrname1", "Dana Lee"),
    plain("hdrcont1", "Santa Cruz, CA • dana@example.com"),
    heading("seceduc1", "EDUCATION"),
    plain("entucsc1", ENTRY),
    plain("roleucsc", SUBTITLE),
    plain("gpaline1", GPA),
    plain("coursew1", COURSEWORK),
  ]),
) as Resume;

const EXPERIENCE: Experience = {
  id: "ucsc", kind: "education", title: "B.S. Computer Engineering", org: "University of California - Santa Cruz",
  dates: null, location: null, entry_id: "entucsc1",
  created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
};

const fact = (id: string, text: string, over: Partial<Fact> = {}): Fact => ({
  id, text, source: "manual", active: true, resume_id: null, bullet_id: null, entry_id: null,
  experience_id: null, message_id: null, created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  ...over,
});

const memory = (facts: Fact[]): Memory =>
  ({
    experiences: [EXPERIENCE],
    facts,
    saved_bullets: [],
    profile: { summary: "", goals: [], skills: [], avoid: [] },
  }) as unknown as Memory;

/** Every text shown in the tree: resume lines, facts, list items and the summary, in order. */
function shownTexts(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: TreeNode[]) => {
    for (const n of list) {
      if (n.type === "resume-line") out.push(n.text);
      else if (n.type === "fact") out.push(n.fact.text);
      else if (n.type === "list-item") out.push(n.text);
      else if (n.type === "summary") out.push(n.text);
      if ("children" in n) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

describe("Education detail lines in About Me", () => {
  const LINES = [ENTRY, SUBTITLE, GPA, COURSEWORK];

  it("shows each master line exactly once when the memory has no facts", () => {
    const texts = shownTexts(buildTree(memory([]), NOW, MASTER));
    for (const line of LINES.slice(1)) expect(texts.filter((t) => t === line)).toHaveLength(1);
  });

  it("shows each master line exactly once when saved facts copy the GPA and coursework lines", () => {
    const facts = [
      fact("f-gpa", GPA, { source: "tutor", experience_id: "ucsc", created_at: "2026-11-29T00:00:00.000Z" }),
      fact("f-course", COURSEWORK, { experience_id: "ucsc" }),
      // Same line, different case and spacing: still the same fact.
      fact("f-gpa-2", "gpa 3.85  dean's honors list.", { experience_id: "ucsc" }),
    ];
    const texts = shownTexts(buildTree(memory(facts), NOW, MASTER));
    expect(texts.filter((t) => t === GPA)).toHaveLength(1);
    expect(texts.filter((t) => t === COURSEWORK)).toHaveLength(1);
    expect(texts.filter((t) => /gpa 3\.85/i.test(t))).toHaveLength(1);
  });

  it("keeps a fact that does not copy a master line", () => {
    const texts = shownTexts(buildTree(memory([fact("f-own", "Co-founded the robotics club", { experience_id: "ucsc" })]), NOW, MASTER));
    expect(texts).toContain("Co-founded the robotics club");
  });
});
