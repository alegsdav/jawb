import { describe, expect, it } from "vitest";
import { outlineFromDoc } from "@/lib/doc/outline";
import { flattenDoc } from "@/lib/doc/model";
import { isEmptyResume, resumeDoc } from "@/lib/resume";
import {
  TEMPLATE_HEADINGS, buildTemplateResume, isBuildDone, isBuildMode, isPlaceholderText, placeholderLines,
} from "@/lib/resumeTemplate";
import { structuralGate, MAX_STRUCTURAL_PER_TURN, NOT_ASKED_REASON } from "@/lib/tutor/guard";
import { BUILD_OPENER, BUILD_RULES, buildTutorContext, TUTOR_RULES } from "@/lib/tutor/prompt";
import { FIXTURE_MASTER, FIXTURE_PROFILE } from "@/lib/tutor/fixtures";

describe("the clean template", () => {
  it("is a valid resume (version 4, a document) that is not empty", () => {
    const t = buildTemplateResume({ name: "Ada Lovelace", email: "ada@example.edu" });
    expect(t.version).toBe(4);
    expect(t.doc?.type).toBe("doc");
    expect(t.header).toMatchObject({ name: "Ada Lovelace", contact: "ada@example.edu" });
    expect(isEmptyResume(t)).toBe(false);
  });

  it("has a blank header when the name and email are not known", () => {
    const t = buildTemplateResume();
    expect(t.header).toMatchObject({ name: "", contact: "" });
  });

  it("is seen by outlineFromDoc as the four headings, each with its placeholder entry", () => {
    const outline = outlineFromDoc(resumeDoc(buildTemplateResume()));
    expect(outline.sections.map((s) => s.title)).toEqual([...TEMPLATE_HEADINGS]);
    const [education, experience, projects, skills] = outline.sections;
    expect(education.items.map((i) => i.title)).toEqual(["[School name]"]);
    expect(education.items[0].location).toBe("[dates]");
    expect(education.items[0].subtitle).toBe("[Your degree]");
    expect(experience.items.map((i) => i.title)).toEqual(["[Employer]"]);
    expect(experience.items[0].bullets.map((b) => b.text)).toEqual(["[What you did — the result]"]);
    expect(projects.items.map((i) => i.title)).toEqual(["[Project name]"]);
    expect(skills.items.map((i) => i.title)).toEqual(["[Languages, tools, frameworks]"]);
  });

  it("puts a placeholder line for every entry, bullet and skills line", () => {
    const lines = placeholderLines(buildTemplateResume());
    expect(lines).toContain("[School name]\t[dates]");
    expect(lines).toContain("[Your degree]");
    expect(lines).toContain("[What you did — the result]");
    expect(lines).toContain("[Languages, tools, frameworks]");
    // No heading is a placeholder.
    expect(lines.some((l) => (TEMPLATE_HEADINGS as readonly string[]).includes(l))).toBe(false);
  });

  it("starts from the same layout as any resume (no unrelated text besides the header and placeholders)", () => {
    const texts = flattenDoc(resumeDoc(buildTemplateResume())).map((p) => p.text).filter((x) => x.trim());
    for (const t of texts) {
      expect(isPlaceholderText(t) || (TEMPLATE_HEADINGS as readonly string[]).includes(t)).toBe(true);
    }
  });
});

describe("placeholder lines", () => {
  it("matches a line made only of bracketed placeholders", () => {
    expect(isPlaceholderText("[School name]\t[dates]")).toBe(true);
    expect(isPlaceholderText("[What you built — the result]")).toBe(true);
    expect(isPlaceholderText("[# users — strong: 1,000+]")).toBe(true);
  });

  it("does not match the student's own text that happens to hold a bracket", () => {
    expect(isPlaceholderText("Grew [# users] by 3x")).toBe(false);
    expect(isPlaceholderText("Built the parser")).toBe(false);
    expect(isPlaceholderText("   ")).toBe(false);
  });
});

describe("build mode", () => {
  const template = buildTemplateResume({ name: "Ada" });

  it("is on for the template only when the student chose it (the settings flag)", () => {
    expect(isBuildMode({}, template)).toBe(false);
    expect(isBuildMode({ build_mode: true }, template)).toBe(true);
  });

  it("is over once no placeholder line is left, whatever the flag says", () => {
    expect(placeholderLines(FIXTURE_MASTER)).toEqual([]);
    expect(isBuildMode({ build_mode: true }, FIXTURE_MASTER)).toBe(false);
  });

  it("recognises the student saying they are finished", () => {
    expect(isBuildDone("I'm done")).toBe(true);
    expect(isBuildDone("ok, I’m done for now")).toBe(true);
    expect(isBuildDone("that's all")).toBe(true);
    expect(isBuildDone("skip the rest")).toBe(true);
    expect(isBuildDone("Stanford, B.S. in computer science")).toBe(false);
    expect(isBuildDone("that's it for Stanford, I worked there two years")).toBe(false);
    // An answer that happens to start with "I'm done" is not the end of the build.
    expect(isBuildDone("I'm done with school in May 2028")).toBe(false);
    expect(isBuildDone("I'm done for now.")).toBe(true);
  });

  it("gives the build opener (no review) with school or latest job chips", () => {
    expect(BUILD_OPENER.message).toMatch(/Let's build your resume together/);
    expect(BUILD_OPENER.question).toMatch(/school/);
    expect(BUILD_OPENER.chips.length).toBeGreaterThanOrEqual(2);
    expect(BUILD_OPENER.chips.length).toBeLessThanOrEqual(3);
  });

  it("adds the build rules to the tutor's context only in build mode", () => {
    const base = {
      profile: { ...FIXTURE_PROFILE, settings: {} },
      daySummary: "",
      experiences: [],
      facts: [],
      master: buildTemplateResume(),
      history: [],
      text: "Stanford",
    };
    const off = buildTutorContext({ ...base, buildMode: false });
    const on = buildTutorContext({ ...base, buildMode: true });
    expect(off.system).not.toContain(BUILD_RULES);
    expect(on.system).toContain(BUILD_RULES);
    expect(on.system.indexOf(TUTOR_RULES)).toBeLessThan(on.system.indexOf(BUILD_RULES));
  });
});

describe("the edit gate in build mode", () => {
  it("refuses a structural edit the student did not ask for, outside build mode", () => {
    const g = structuralGate({ editAsked: false, appliedSoFar: 0 });
    expect(g).toEqual({ ok: false, reason: NOT_ASKED_REASON });
  });

  it("allows structural actions in build mode without an ask", () => {
    expect(structuralGate({ editAsked: false, appliedSoFar: 0, buildMode: true })).toEqual({ ok: true });
    expect(structuralGate({ editAsked: false, appliedSoFar: 2, buildMode: true })).toEqual({ ok: true });
  });

  it("still caps build-mode edits at three per turn", () => {
    expect(MAX_STRUCTURAL_PER_TURN).toBe(3);
    const refused = structuralGate({ editAsked: false, appliedSoFar: 3, buildMode: true });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toMatch(/at most 3/);
  });
});
