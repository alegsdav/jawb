import { describe, expect, it } from "vitest";
import { findParagraph, paragraph, paragraphText } from "@/lib/doc/model";
import type { DocBlock, DocJSON, DocMark } from "@/lib/doc/types";
import { resumeDoc, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import type { StructuralAction } from "@/lib/tutor/actions";
import { applyDocOp, cloneEntryTemplate, UNKNOWN_DATES, type DocOpContext } from "@/lib/tutor/docOps";
import type { Experience } from "@/lib/tutor/types";

// The layout of the real test resume (see the QA excerpt): tab-separated lines with a right tab stop.
//   PROJECTS
//     CardSniffer<TAB>Aug. 2026 - Present            (bold, tab stop)  + bullet
//   EXPERIENCE
//     Ellis Chi, CPA<TAB>June 2026 - Present          (bold, tab stop)
//     AI Operations Intern<TAB>Saratoga, CA           (italic, tab stop) + bullets
const TAB_STOPS = [{ pos: 540, align: "right" as const }];
const BOLD: DocMark[] = [{ type: "bold" }];
const ITALIC: DocMark[] = [{ type: "italic" }];

const p = (id: string, text: string, marks?: DocMark[]): DocBlock =>
  paragraph(text, { marks, attrs: { id, tabStops: TAB_STOPS } });
const heading = (id: string, text: string): DocBlock => paragraph(text, { attrs: { id, borderBottom: true } });
const bullets = (...items: [string, string][]): DocBlock => ({
  type: "bulletList",
  content: items.map(([id, text]) => ({ type: "listItem", content: [paragraph(text, { attrs: { id } })] })),
});

function excerptResume(): Resume {
  const doc: DocJSON = {
    type: "doc",
    content: [
      paragraph("Ada Chen", { attrs: { id: "name" }, marks: BOLD }),
      heading("h-proj", "PROJECTS"),
      p("e-proj", "CardSniffer\tAug. 2026 - Present", BOLD),
      bullets(["b-proj", "Built a sniffer for parking data"]),
      heading("h-exp", "EXPERIENCE"),
      p("e-chi", "Ellis Chi, CPA\tJune 2026 - Present", BOLD),
      p("e-chis", "AI Operations Intern\tSaratoga, CA", ITALIC),
      bullets(["b-chi", "Trimmed clinical record processing time by 93%"]),
    ],
  };
  return withDoc({ header: { name: "", contact: "" }, sections: [] }, doc);
}

const exp = (over: Partial<Experience> & Pick<Experience, "id" | "kind" | "title">): Experience => ({
  org: null, dates: null, location: null, entry_id: null,
  created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
  ...over,
});

const ctx: DocOpContext = {
  experiences: [
    exp({ id: "exp-card", kind: "project", title: "CardSniffer", dates: "Aug. 2026 - Present", entry_id: "e-proj" }),
    exp({ id: "exp-chi", kind: "work", title: "AI Operations Intern", org: "Ellis Chi, CPA", dates: "June 2026 - Present", location: "Saratoga, CA", entry_id: "e-chi" }),
    exp({ id: "exp-qa", kind: "project", title: "QA-Volunteer math tutor" }),
    exp({ id: "exp-dated", kind: "project", title: "Parking App", dates: "2025", location: "Oakland, CA" }),
  ],
  savedBullets: [],
};

/** The text of a paragraph, and the marks of each of its text runs (in order), for comparing with a template. */
function linesOf(r: Resume, id: string) {
  const found = findParagraph(resumeDoc(r), id);
  if (!found) throw new Error(`no paragraph ${id}`);
  const runs = (found.node.content ?? []).filter((n) => n.type === "text").map((n) => (n.type === "text" ? n.marks ?? [] : []));
  return { text: found.text, runs, tabStops: found.node.attrs.tabStops };
}

describe("a swapped-in entry keeps the template's two-part title line", () => {
  it("a project swapped in for a project reads '<title><tab>[dates]' with the template's marks and tab stops", () => {
    const r = excerptResume();
    const action: StructuralAction = { type: "replace_entry", entry_id: "e-proj", experience_id: "exp-qa" };
    const res = applyDocOp(r, action, ctx);
    const title = linesOf(res.resume, res.inserted[0]);
    expect(title.text).toBe(`QA-Volunteer math tutor\t${UNKNOWN_DATES}`);
    // Same look as the template: bold title, the same run after the tab (bold), and the tab stop.
    expect(title.runs).toEqual([BOLD, BOLD]);
    expect(title.tabStops).toEqual(TAB_STOPS);
    // A project has no subtitle line: the entry is the title line and its two placeholder bullets.
    expect(res.inserted).toHaveLength(3);
    expect(res.library).toEqual([
      { op: "experience.offResume", experience_id: "exp-card", bullets: ["Built a sniffer for parking data"], entry_id: "e-proj" },
      { op: "experience.toResume", experience_id: "exp-qa", entry_id: res.inserted[0] },
    ]);
  });

  it("the dates of a known experience go after the tab, and the location goes on a subtitle line", () => {
    const res = applyDocOp(excerptResume(), { type: "add_entry", section_id: "h-proj", experience_id: "exp-dated" }, ctx);
    expect(linesOf(res.resume, res.inserted[0]).text).toBe("Parking App\t2025");
    // No org on this experience: the subtitle carries only the location, after the tab.
    expect(linesOf(res.resume, res.inserted[1]).text).toBe("\tOakland, CA");
  });

  it("an entry added to the experience section reads the same way: org-first for a work entry", () => {
    const res = applyDocOp(excerptResume(), { type: "add_entry", section_id: "h-exp", experience_id: "exp-chi" }, ctx);
    const title = linesOf(res.resume, res.inserted[0]);
    expect(title.text).toBe("Ellis Chi, CPA\tJune 2026 - Present");
    expect(title.runs).toEqual([BOLD, BOLD]);
    expect(linesOf(res.resume, res.inserted[1]).text).toBe("AI Operations Intern\tSaratoga, CA");
    expect(linesOf(res.resume, res.inserted[1]).runs).toEqual([ITALIC, ITALIC]);
  });

  it("the new title line keeps the template's mark on the part after the tab, not the title's", () => {
    // A template whose dates are italic and whose title is bold: the placeholder dates must come out italic.
    const doc: DocJSON = {
      type: "doc",
      content: [heading("h-proj", "PROJECTS"), { type: "paragraph", attrs: { id: "t1", tabStops: TAB_STOPS }, content: [
        { type: "text", text: "CardSniffer", marks: BOLD }, { type: "tab" }, { type: "text", text: "Aug. 2026", marks: ITALIC },
      ] }, bullets(["tb", "Built it"])],
    };
    const r = withDoc({ header: { name: "", contact: "" }, sections: [] }, doc);
    const res = applyDocOp(r, { type: "add_entry", section_id: "h-proj", experience_id: "exp-qa" }, ctx);
    const title = linesOf(res.resume, res.inserted[0]);
    expect(title.text).toBe(`QA-Volunteer math tutor\t${UNKNOWN_DATES}`);
    expect(title.runs).toEqual([BOLD, ITALIC]);
  });

  it("clones the section's entry template for a new entry, so the template lines are the excerpt's", () => {
    const template = cloneEntryTemplate(excerptResume(), "h-exp");
    const lines = template.blocks.flatMap((b) => (b.type === "paragraph" ? [paragraphText(b)] : []));
    expect(lines).toContain("Ellis Chi, CPA\tJune 2026 - Present");
  });
});

describe("edit_entry follows the same two-part layout", () => {
  it("changing the dates of a project edits the title line's right part", () => {
    const res = applyDocOp(excerptResume(), { type: "edit_entry", entry_id: "e-proj", dates: "Jan 2026" }, ctx);
    expect(linesOf(res.resume, "e-proj").text).toBe("CardSniffer\tJan 2026");
    expect(linesOf(res.resume, "e-proj").runs).toEqual([BOLD, BOLD]);
  });
});
