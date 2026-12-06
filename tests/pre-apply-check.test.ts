import { describe, expect, it } from "vitest";
import { buildDoc, flattenDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import { applyPreApplyFix, preApplyIssues, type PreApplyIssue } from "@/lib/preApplyCheck";
import { emptyResume, resumeDoc, withDoc } from "@/lib/resume";
import type { DocMark } from "@/lib/doc/types";
import type { Resume } from "@/lib/types";

const line = (id: string, text: string, marks?: DocMark[]): FlatEntry => ({
  node: paragraph(text, { attrs: { id }, marks }),
  listType: null,
  depth: 0,
  bullet: false,
});

const bullet = (id: string, text: string, style?: { fontSize?: string; fontFamily?: string }): FlatEntry => ({
  node: paragraph(text, { attrs: { id }, marks: style ? [{ type: "textStyle", attrs: style }] : undefined }),
  listType: "bulletList",
  depth: 1,
  bullet: true,
});

const copy = (...entries: FlatEntry[]): Resume => withDoc(emptyResume(), buildDoc(entries));

const kinds = (issues: PreApplyIssue[]) => issues.map((i) => i.kind);

describe("placeholder", () => {
  it("flags a visible paragraph with a [bracketed] placeholder, with no fix", () => {
    const issues = preApplyIssues(copy(line("a", "Led [N] people")));
    expect(issues).toEqual([
      { kind: "placeholder", message: 'Still has a [placeholder]: "Led [N] people"', paragraph_id: "a" },
    ]);
  });

  it("truncates the quoted text to 60 characters", () => {
    const long = `${"x".repeat(70)} [N]`;
    const [issue] = preApplyIssues(copy(line("a", long)));
    expect(issue.message).toBe(`Still has a [placeholder]: "${"x".repeat(60)}…"`);
  });

  it("does not flag brackets without content", () => {
    expect(preApplyIssues(copy(line("a", "Fine []")))).toEqual([]);
  });
});

describe("date_format", () => {
  it("flags the minority numeric date and converts it to the short month name", () => {
    const issues = preApplyIssues(copy(line("a", "Acme\tJan 2024"), line("b", "Beta\t01/2023"), line("c", "Gamma\tFeb 2022")));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: "date_format", paragraph_id: "b", fix: { text: "Beta\tJan 2023" } });
  });

  it("converts month names to numbers when numbers are the majority", () => {
    const issues = preApplyIssues(copy(line("a", "A\t01/2024"), line("b", "B\t02/2023"), line("c", "C\tJan 2022")));
    expect(issues).toEqual([
      expect.objectContaining({ kind: "date_format", paragraph_id: "c", fix: expect.objectContaining({ text: "C\t01/2022" }) }),
    ]);
  });

  it("ties between month names and numbers keep the month-name style", () => {
    const issues = preApplyIssues(copy(line("a", "A\tJan 2024"), line("b", "B\t01/2023")));
    expect(issues).toEqual([expect.objectContaining({ paragraph_id: "b", fix: expect.objectContaining({ text: "B\tJan 2023" }) })]);
  });

  it("an all-numeric copy has no date issue", () => {
    expect(preApplyIssues(copy(line("a", "A\t01/2024"), line("b", "B\t02/2023")))).toEqual([]);
  });

  it("bare years never conflict with month names", () => {
    expect(preApplyIssues(copy(line("a", "A\t2024"), line("b", "B\tJan 2023")))).toEqual([]);
  });

  it("flags the abbreviated minority when full and short month names are mixed", () => {
    const issues = preApplyIssues(copy(line("a", "A\tJanuary 2024"), line("b", "B\tFeb 2023"), line("c", "C\tMarch 2022")));
    expect(issues).toEqual([expect.objectContaining({ kind: "date_format", paragraph_id: "b", fix: expect.objectContaining({ text: "B\tFebruary 2023" }) })]);
  });

  it("only the date part after the tab is changed", () => {
    const issues = preApplyIssues(copy(line("a", "Jan 2024 notes\tJan 2024"), line("b", "Beta\t01/2023")));
    expect(issues[0].fix?.text).toBe("Beta\tJan 2023");
  });
});

describe("open_end", () => {
  it("flags the minority open-end word and replaces it with the majority word", () => {
    const issues = preApplyIssues(copy(line("a", "A\tPresent"), line("b", "B\tPresent"), line("c", "C\tCurrent")));
    expect(issues).toEqual([
      expect.objectContaining({ kind: "open_end", paragraph_id: "c", fix: expect.objectContaining({ text: "C\tPresent" }) }),
    ]);
  });

  it("a tie goes to Present", () => {
    const issues = preApplyIssues(copy(line("a", "A\tNow"), line("b", "B\tPresent")));
    expect(issues).toEqual([expect.objectContaining({ paragraph_id: "a", fix: expect.objectContaining({ text: "A\tPresent" }) })]);
  });

  it("Present alone is not an issue", () => {
    expect(preApplyIssues(copy(line("a", "A\tPresent"), line("b", "B\tPresent")))).toEqual([]);
  });
});

describe("style", () => {
  const body = (sizes: string[]) => sizes.map((s, i) => bullet(`b${i}`, `Point ${i}`, { fontSize: s, fontFamily: "Calibri" }));

  it("flags a bullet whose size differs from the majority, with no fix", () => {
    const issues = preApplyIssues(copy(...body(["11pt", "11pt", "9pt"])));
    expect(issues).toEqual([
      { kind: "style", message: "This bullet's font size differs from your other bullets.", paragraph_id: "b2" },
    ]);
  });

  it("flags a bullet whose font family differs from the majority", () => {
    const issues = preApplyIssues(
      copy(bullet("a", "One", { fontFamily: "Calibri" }), bullet("b", "Two", { fontFamily: "Calibri" }), bullet("c", "Three", { fontFamily: "Arial" })),
    );
    expect(issues).toEqual([
      { kind: "style", message: "This bullet's font differs from your other bullets.", paragraph_id: "c" },
    ]);
  });

  it("two bullets that differ are a tie, so nothing is flagged", () => {
    expect(preApplyIssues(copy(bullet("a", "One", { fontSize: "11pt" }), bullet("b", "Two", { fontSize: "9pt" })))).toEqual([]);
  });

  it("uses the dominant mark of each bullet", () => {
    const mixed: FlatEntry = {
      node: {
        type: "paragraph",
        attrs: { id: "m" },
        content: [
          { type: "text", text: "Mostly text", marks: [{ type: "textStyle", attrs: { fontSize: "11pt", fontFamily: "Calibri" } }] },
          { type: "text", text: " x", marks: [{ type: "textStyle", attrs: { fontSize: "9pt", fontFamily: "Calibri" } }] },
        ],
      },
      listType: "bulletList",
      depth: 1,
      bullet: true,
    };
    expect(preApplyIssues(copy(mixed, ...body(["11pt", "11pt"])))).toEqual([]);
  });
});

describe("repeated_word", () => {
  it("flags the same word twice in a row and removes the second", () => {
    const issues = preApplyIssues(copy(line("a", "Built the the dashboard")));
    expect(issues).toEqual([
      expect.objectContaining({ kind: "repeated_word", paragraph_id: "a", fix: expect.objectContaining({ text: "Built the dashboard" }) }),
    ]);
  });

  it("is case-insensitive", () => {
    const [issue] = preApplyIssues(copy(line("a", "And and then")));
    expect(issue.fix?.text).toBe("And then");
  });

  it("flags a three-word phrase with a repeat", () => {
    expect(kinds(preApplyIssues(copy(line("a", "Designed for for users"))))).toEqual(["repeated_word"]);
  });

  it("does not flag numbers", () => {
    expect(preApplyIssues(copy(line("a", "Sold 10 10 units")))).toEqual([]);
  });

  it("keeps the rest of the text exactly, tabs included", () => {
    const [issue] = preApplyIssues(copy(line("a", "Acme\tthe the  City")));
    expect(issue.fix?.text).toBe("Acme\tthe  City");
  });

  it("does not flag correct doubled words", () => {
    expect(preApplyIssues(copy(line("a", "the team had had to rebuild")))).toEqual([]);
    expect(preApplyIssues(copy(line("a", "the problem that that caused")))).toEqual([]);
    expect(preApplyIssues(copy(line("a", "Had had to rebuild")))).toEqual([]);
  });

  it("still flags a real repeat after a correct doubled word", () => {
    const [issue] = preApplyIssues(copy(line("a", "the team had had to fix the the bug")));
    expect(issue).toMatchObject({ kind: "repeated_word", message: '"the the" repeats a word.', fix: { text: "the team had had to fix the bug" } });
  });

  it("fixes real repeats and leaves correct doubled words alone", () => {
    const [issue] = preApplyIssues(copy(line("a", "Built the the dashboard and and docs; the team had had to rebuild")));
    expect(issue.fix?.text).toBe("Built the dashboard and docs; the team had had to rebuild");
  });

  it("flags a tripled word even when its first two words are a correct double", () => {
    const [issue] = preApplyIssues(copy(line("a", "we had had had to rebuild")));
    expect(issue?.kind).toBe("repeated_word");
    expect(issue.fix?.text).toBe("we had to rebuild");
  });

  it("fixes a tripled word in one step", () => {
    const [issue] = preApplyIssues(copy(line("a", "Fixed the the the bug")));
    expect(issue.fix?.text).toBe("Fixed the bug");
  });
});

describe("applyPreApplyFix", () => {
  it("sets the paragraph text and keeps the marks of other paragraphs", () => {
    const bold: DocMark[] = [{ type: "bold" }];
    const resume = copy(line("a", "Built the the dashboard", bold), line("b", "Keep [me]", bold));
    const [issue] = preApplyIssues(resume).filter((i) => i.kind === "repeated_word");
    const next = applyPreApplyFix(resume, issue);
    const paras = flattenDoc(resumeDoc(next));
    expect(paras[0].text).toBe("Built the dashboard");
    expect(paras[0].node.content?.[0]).toMatchObject({ marks: bold });
    expect(paras[1].node).toEqual(flattenDoc(resumeDoc(resume))[1].node);
  });

  it("returns the resume unchanged for an unknown paragraph or an issue without a fix", () => {
    const resume = copy(line("a", "Built the the dashboard"));
    expect(applyPreApplyFix(resume, { kind: "repeated_word", message: "", paragraph_id: "nope", fix: { text: "x", edits: [{ from: 0, to: 1, text: "x" }] } })).toBe(resume);
    expect(applyPreApplyFix(resume, { kind: "placeholder", message: "", paragraph_id: "a" })).toBe(resume);
  });
});

describe("ordering and cap", () => {
  it("lists issues in document order and caps them at 12", () => {
    const entries = Array.from({ length: 15 }, (_, i) => line(`p${i}`, `Line ${i} [X]`));
    const issues = preApplyIssues(copy(...entries));
    expect(issues).toHaveLength(12);
    expect(issues.map((i) => i.paragraph_id)).toEqual(entries.slice(0, 12).map((e) => e.node.attrs.id));
  });
});

describe("fixes keep the line's formatting", () => {
  it("removes a repeated word without touching a bold keyword later in the line", () => {
    const bold: DocMark[] = [{ type: "bold" }];
    const resume = copy({
      node: {
        type: "paragraph",
        attrs: { id: "a" },
        content: [
          { type: "text", text: "Built the the " },
          { type: "text", text: "React", marks: bold },
          { type: "text", text: " dashboard" },
        ],
      },
      listType: "bulletList",
      depth: 1,
      bullet: true,
    });
    const [issue] = preApplyIssues(resume);
    const next = applyPreApplyFix(resume, issue);
    const content = flattenDoc(resumeDoc(next))[0].node.content ?? [];
    expect(content.map((n) => (n.type === "text" ? n.text : ""))).toEqual(["Built the ", "React", " dashboard"]);
    expect(content[1]).toMatchObject({ marks: bold });
  });

  it("fixes a date after a bold title and leaves the title bold", () => {
    const bold: DocMark[] = [{ type: "bold" }];
    const resume = copy(
      line("a", "Alpha\tJan 2024"),
      line("b", "Beta\tFeb 2023"),
      {
        node: {
          type: "paragraph",
          attrs: { id: "c" },
          content: [{ type: "text", text: "Acme", marks: bold }, { type: "tab" }, { type: "text", text: "03/2022" }],
        },
        listType: null,
        depth: 0,
        bullet: false,
      },
    );
    const issue = preApplyIssues(resume).find((i) => i.paragraph_id === "c");
    expect(issue?.fix?.text).toBe("Acme\tMar 2022");
    const content = flattenDoc(resumeDoc(applyPreApplyFix(resume, issue!)))[2].node.content ?? [];
    expect(content[0]).toMatchObject({ text: "Acme", marks: bold });
    expect(content[2]).toMatchObject({ text: "Mar 2022" });
  });
});

describe("default font", () => {
  it("never flags bullets that use the document's default font against ones with an explicit font", () => {
    const issues = preApplyIssues(
      copy(
        bullet("a", "One", { fontFamily: "Calibri" }),
        bullet("b", "Two", { fontFamily: "Calibri" }),
        bullet("c", "Three", { fontFamily: "Calibri" }),
        bullet("d", "Four"),
        bullet("e", "Five"),
      ),
    );
    expect(kinds(issues)).toEqual([]);
  });
});
