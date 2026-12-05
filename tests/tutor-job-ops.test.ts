import { describe, expect, it } from "vitest";
import { buildDoc, flattenDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import { outlineFromDoc } from "@/lib/doc/outline";
import type { ParagraphAttrs } from "@/lib/doc/types";
import { emptyResume, resumeDoc, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import { applyJobAction, JobOpError, jobActionNote, type JobAction } from "@/lib/tutor/jobOps";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";

const line = (id: string, text: string, attrs: Partial<ParagraphAttrs> = {}): FlatEntry => ({
  node: paragraph(text, { attrs: { ...attrs, id } }), listType: null, depth: 0, bullet: false,
});
const heading = (id: string, text: string): FlatEntry => line(id, text, { borderBottom: true });
const bullet = (id: string, text: string, attrs: Partial<ParagraphAttrs> = {}): FlatEntry => ({
  node: paragraph(text, { attrs: { ...attrs, id } }), listType: "bulletList", depth: 1, bullet: true,
});

const copyOf = (entries: FlatEntry[]): Resume => withDoc(emptyResume(), buildDoc(entries));

const COPY = copyOf([
  line("hname", "Jordan Lee"),
  line("hcont", "Boston, MA • jordan@example.com", { textAlign: "center" }),
  heading("secexp", "EXPERIENCE"),
  line("entacme", "Acme Corp\tBoston, MA"),
  line("roleacme", "Data Analyst\tJun 2025 – Aug 2025"),
  bullet("b1", "Built a dashboard for weekly sales numbers", { spaceAfter: 4 }),
  bullet("b2", "Cleaned 3 years of order data"),
  heading("secproj", "PROJECTS"),
  line("entproj", "Campus app\tOpen source"),
  bullet("bp1", "Shipped a timetable app used by 200 students"),
  heading("secskill", "SKILLS"),
  line("skllang", "Languages: Python, SQL"),
  line("sktools", "Tools: Git"),
  heading("seceduc", "EDUCATION"),
  line("enturi", "State University\tBoston, MA"),
]);

const ids = (r: Resume) => flattenDoc(resumeDoc(r)).map((p) => p.id);
const texts = (r: Resume) => flattenDoc(resumeDoc(r)).map((p) => p.text);
const titles = (r: Resume) => outlineFromDoc(resumeDoc(r)).sections.map((s) => s.title);
const paraOf = (r: Resume, id: string) => flattenDoc(resumeDoc(r)).find((p) => p.id === id);

const swap = (bullet_id: string, text: string): JobAction => ({ type: "swap_bullet", bullet_id, text, fact_ids: [], why: "test" });
const move = (section_id: string, direction: "up" | "down"): JobAction => ({ type: "move_section", section_id, direction });
const skill = (text: string): JobAction => ({ type: "add_skill", text, fact_ids: [] });
const headline = (text: string): JobAction => ({ type: "set_headline", text, why: "test" });
const cut = (...targets: ({ bullet_id: string } | { entry_id: string })[]): JobAction => ({ type: "cut", targets, why: "test" });

describe("swap_bullet", () => {
  it("replaces the bullet text, keeps its id, type, paragraph attributes and marks", () => {
    const bolded = copyOf([
      line("hname", "Jordan Lee"),
      line("hcont", "Boston, MA"),
      heading("secexp", "EXPERIENCE"),
      line("entacme", "Acme Corp\tBoston, MA"),
      { node: paragraph("Built a dashboard", { attrs: { id: "b1", spaceAfter: 4 }, marks: [{ type: "bold" }] }), listType: "bulletList", depth: 1, bullet: true },
    ]);
    const result = applyJobAction(bolded, swap("b1", "Built a reporting dashboard"));
    const after = paraOf(result.resume, "b1");
    expect(after?.text).toBe("Built a reporting dashboard");
    expect(after?.listType).toBe("bulletList");
    expect(after?.node.attrs).toEqual({ id: "b1", spaceAfter: 4 });
    expect(after?.node.content).toEqual([{ type: "text", text: "Built a reporting dashboard", marks: [{ type: "bold" }] }]);
  });

  it("changes only that bullet, reporting nothing added or removed", () => {
    const result = applyJobAction(COPY, swap("b2", "Cleaned and validated 3 years of order data"));
    expect(ids(result.resume)).toEqual(ids(COPY));
    expect(texts(result.resume).filter((t) => !texts(COPY).includes(t))).toEqual(["Cleaned and validated 3 years of order data"]);
    expect(result.inserted).toEqual([]);
    expect(result.removed).toEqual([]);
  });

  it("throws JobOpError on a bullet that is not on the copy", () => {
    expect(() => applyJobAction(COPY, swap("nope", "x"))).toThrow(new JobOpError("That bullet is not on this copy."));
  });
});

describe("move_section", () => {
  it("moves a section down as a whole block and leaves the header in place", () => {
    const result = applyJobAction(COPY, move("secexp", "down"));
    expect(titles(result.resume)).toEqual(["PROJECTS", "EXPERIENCE", "SKILLS", "EDUCATION"]);
    expect(ids(result.resume)).toEqual([
      "hname", "hcont",
      "secproj", "entproj", "bp1",
      "secexp", "entacme", "roleacme", "b1", "b2",
      "secskill", "skllang", "sktools",
      "seceduc", "enturi",
    ]);
  });

  it("moves a section up", () => {
    const result = applyJobAction(COPY, move("secproj", "up"));
    expect(titles(result.resume)).toEqual(["PROJECTS", "EXPERIENCE", "SKILLS", "EDUCATION"]);
    expect(ids(result.resume).slice(0, 2)).toEqual(["hname", "hcont"]);
  });

  it("throws at the top and at the bottom", () => {
    expect(() => applyJobAction(COPY, move("secexp", "up"))).toThrow(new JobOpError("That section is already at the top."));
    expect(() => applyJobAction(COPY, move("seceduc", "down"))).toThrow(new JobOpError("That section is already at the bottom."));
  });

  it("never moves the header, however far sections move", () => {
    let r = COPY;
    for (const id of ["seceduc", "secskill", "secproj"]) r = applyJobAction(r, move(id, "up")).resume;
    for (const id of ["secexp", "secproj"]) r = applyJobAction(r, move(id, "down")).resume;
    expect(ids(r).slice(0, 2)).toEqual(["hname", "hcont"]);
    expect(outlineFromDoc(resumeDoc(r)).header.name).toBe("Jordan Lee");
  });

  it("moves a section in the fixture master used as a job copy", () => {
    const result = applyJobAction(FIXTURE_MASTER, move("seclead1", "up"));
    expect(titles(result.resume)).toEqual(["EXPERIENCE", "LEADERSHIP", "PROJECTS", "EDUCATION"]);
  });

  it("throws JobOpError on a section that is not on the copy", () => {
    expect(() => applyJobAction(COPY, move("nope", "up"))).toThrow(new JobOpError("That section is not on this copy."));
  });
});

describe("add_skill", () => {
  it("appends to the first line with a label", () => {
    const result = applyJobAction(COPY, skill("Go"));
    expect(texts(result.resume)).toContain("Languages: Python, SQL, Go");
    expect(paraOf(result.resume, "skllang")?.node.attrs.id).toBe("skllang");
    expect(result.inserted).toEqual([]);
  });

  it("appends to the first line of a skills section that has no label", () => {
    const plain = copyOf([heading("secskill", "SKILLS"), line("skpy", "Python, SQL")]);
    expect(texts(applyJobAction(plain, skill("Go")).resume)).toEqual(["SKILLS", "Python, SQL, Go"]);
  });

  it("matches a whole word only, case-insensitively", () => {
    expect(texts(applyJobAction(COPY, skill("Pytho")).resume)).toContain("Languages: Python, SQL, Pytho");
    expect(() => applyJobAction(COPY, skill("python"))).toThrow(new JobOpError("python is already in your skills."));
    expect(() => applyJobAction(COPY, skill("sql"))).toThrow(new JobOpError("sql is already in your skills."));
  });

  it("does not double a separator the line already ends with", () => {
    const trailing = copyOf([heading("secskill", "SKILLS"), line("sk", "Python, SQL, ")]);
    expect(texts(applyJobAction(trailing, skill("Go")).resume)).toEqual(["SKILLS", "Python, SQL, Go"]);
    const labelled = copyOf([heading("secskill", "SKILLS"), line("sk", "Languages: ")]);
    expect(texts(applyJobAction(labelled, skill("Go")).resume)).toEqual(["SKILLS", "Languages: Go"]);
  });

  it("keeps the line's marks when it ends in a link", () => {
    const linked = copyOf([
      heading("secskill", "SKILLS"),
      {
        node: {
          type: "paragraph",
          attrs: { id: "sk" },
          content: [
            { type: "text", text: "Tools: ", marks: [{ type: "bold" }] },
            { type: "text", text: "Git", marks: [{ type: "bold" }, { type: "link", attrs: { href: "https://git-scm.com" } }] },
          ],
        },
        listType: null, depth: 0, bullet: false,
      },
    ]);
    const after = paraOf(applyJobAction(linked, skill("Go")).resume, "sk");
    expect(after?.text).toBe("Tools: Git, Go");
    expect(after?.node.content?.[2]).toEqual({ type: "text", text: ", Go", marks: [{ type: "bold" }] });
  });

  it("throws when the copy has no skills section", () => {
    expect(() => applyJobAction(FIXTURE_MASTER, skill("Go"))).toThrow(new JobOpError("This copy has no Skills section to add it to."));
  });
});

describe("set_headline", () => {
  it("inserts a headline after the contact line, copying its alignment", () => {
    const result = applyJobAction(COPY, headline("Data analyst with two years of SQL and Python"));
    expect(texts(result.resume).slice(0, 4)).toEqual([
      "Jordan Lee",
      "Boston, MA • jordan@example.com",
      "Data analyst with two years of SQL and Python",
      "EXPERIENCE",
    ]);
    const [id] = result.inserted;
    expect(ids(COPY)).not.toContain(id);
    expect(paraOf(result.resume, id)?.node.attrs).toEqual({ id, textAlign: "center" });
    expect(result.removed).toEqual([]);
  });

  it("replaces the headline line when the copy already has one, keeping its id and attributes", () => {
    const withHeadline = copyOf([
      line("hname", "Jordan Lee"),
      line("hcont", "Boston, MA"),
      line("hhead", "Old headline", { textAlign: "center" }),
      heading("secexp", "EXPERIENCE"),
      line("entacme", "Acme Corp\tBoston, MA"),
    ]);
    const result = applyJobAction(withHeadline, headline("New headline"));
    expect(texts(result.resume).slice(0, 3)).toEqual(["Jordan Lee", "Boston, MA", "New headline"]);
    expect(ids(result.resume)).toEqual(ids(withHeadline));
    expect(paraOf(result.resume, "hhead")?.node.attrs).toEqual({ id: "hhead", textAlign: "center" });
    expect(result.inserted).toEqual([]);
  });

  it("replaces the headline it wrote earlier instead of adding another", () => {
    const first = applyJobAction(COPY, headline("First headline"));
    const second = applyJobAction(first.resume, headline("Second headline"));
    expect(texts(second.resume).filter((t) => t.includes("headline"))).toEqual(["Second headline"]);
    expect(second.inserted).toEqual([]);
  });

  it("never overwrites a second contact line: it inserts the headline after it", () => {
    const twoContacts = copyOf([
      line("hname", "Jordan Lee"),
      line("hcont", "Boston, MA"),
      line("hcon2", "jordan@example.com | github.com/jlee"),
      heading("secexp", "EXPERIENCE"),
      line("entacme", "Acme Corp\tBoston, MA"),
    ]);
    const result = applyJobAction(twoContacts, headline("Data analyst"));
    expect(texts(result.resume).slice(0, 4)).toEqual(["Jordan Lee", "Boston, MA", "jordan@example.com | github.com/jlee", "Data analyst"]);
    expect(result.inserted).toHaveLength(1);
  });

  it("never overwrites a location line that is not contact details: it inserts after it", () => {
    const located = copyOf([
      line("hname", "Jordan Lee"),
      line("hcont", "jordan@example.com"),
      line("hloc", "Boston, MA"),
      heading("secexp", "EXPERIENCE"),
    ]);
    const result = applyJobAction(located, headline("Data analyst"));
    expect(texts(result.resume)).toEqual(["Jordan Lee", "jordan@example.com", "Boston, MA", "Data analyst", "EXPERIENCE"]);
    expect(result.inserted).toHaveLength(1);
  });

  it("with no sections, inserts after the first line instead of scanning the whole document", () => {
    const loose = copyOf([line("hname", "Jordan Lee"), line("p1", "Built dashboards"), line("p2", "Cleaned data")]);
    const result = applyJobAction(loose, headline("Data analyst"));
    expect(texts(result.resume)).toEqual(["Jordan Lee", "Data analyst", "Built dashboards", "Cleaned data"]);
  });

  it("gives an inserted headline the marks of the line above it", () => {
    const styled = copyOf([
      line("hname", "Jordan Lee"),
      { node: paragraph("jordan@example.com", { attrs: { id: "hcont" }, marks: [{ type: "italic" }] }), listType: null, depth: 0, bullet: false },
      heading("secexp", "EXPERIENCE"),
    ]);
    const result = applyJobAction(styled, headline("Data analyst"));
    expect(paraOf(result.resume, result.inserted[0])?.node.content).toEqual([
      { type: "text", text: "Data analyst", marks: [{ type: "italic" }] },
    ]);
  });

  it("is named in the chat note", () => {
    expect(jobActionNote(headline("x"), COPY)).toBe("Set the headline");
  });
});

describe("cut", () => {
  it("removes a bullet", () => {
    const result = applyJobAction(COPY, cut({ bullet_id: "b1" }));
    expect(ids(result.resume)).not.toContain("b1");
    expect(result.removed).toEqual(["b1"]);
    expect(result.inserted).toEqual([]);
    expect(jobActionNote(cut({ bullet_id: "b1" }), COPY)).toBe("Cut 1 bullet");
  });

  it("removes several bullets and counts them in the note", () => {
    const action = cut({ bullet_id: "b1" }, { bullet_id: "b2" });
    const result = applyJobAction(COPY, action);
    expect(result.removed).toEqual(["b1", "b2"]);
    expect(jobActionNote(action, COPY)).toBe("Cut 2 bullets");
  });

  it("removes an entry's blocks the way remove_entry does and names it in the note", () => {
    const action = cut({ entry_id: "entacme" });
    const result = applyJobAction(COPY, action);
    expect(result.removed).toEqual(["entacme", "roleacme", "b1", "b2"]);
    expect(titles(result.resume)).toEqual(["EXPERIENCE", "PROJECTS", "SKILLS", "EDUCATION"]);
    expect(ids(result.resume)).toEqual(ids(COPY).filter((id) => !result.removed.includes(id)));
    expect(jobActionNote(action, COPY)).toBe("Cut Acme Corp");
  });

  it("throws JobOpError on a bullet or entry that is not on the copy, and changes nothing", () => {
    expect(() => applyJobAction(COPY, cut({ bullet_id: "b1" }, { bullet_id: "nope" }))).toThrow(new JobOpError("That bullet is not on this copy."));
    expect(() => applyJobAction(COPY, cut({ entry_id: "nope" }))).toThrow(new JobOpError("That entry is not on this copy."));
  });
});

describe("applyJobAction, for every action", () => {
  const actions: JobAction[] = [
    swap("b1", "Built a dashboard"),
    move("secproj", "up"),
    skill("Go"),
    headline("Data analyst"),
    cut({ entry_id: "entacme" }),
  ];

  it("reports the doc before the change as previous", () => {
    for (const action of actions) {
      expect(applyJobAction(COPY, action).previous).toEqual(resumeDoc(COPY));
    }
  });

  it("never mutates the input resume", () => {
    const before = JSON.stringify(COPY);
    for (const action of actions) applyJobAction(COPY, action);
    expect(JSON.stringify(COPY)).toBe(before);
  });

  it("writes a note for each action that names what changed", () => {
    expect(jobActionNote(swap("b2", "x"), COPY)).toBe("Swapped a bullet in Acme Corp");
    expect(jobActionNote(move("secexp", "down"), COPY)).toBe("Moved EXPERIENCE down");
    expect(jobActionNote(skill("Go"), COPY)).toBe("Added Go to Skills");
    expect(jobActionNote(headline("x"), COPY)).toBe("Set the headline");
    expect(jobActionNote(cut({ entry_id: "entproj" }), COPY)).toBe("Cut Campus app");
  });
});
