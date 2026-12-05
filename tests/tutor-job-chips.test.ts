import { describe, expect, it } from "vitest";
import { chipsFor, pickChips, type ChipContext } from "@/lib/tutor/chips";
import { jobActionLine, type JobOnlyTutorAction } from "@/lib/tutor/actions";
import { MASTER_SCOPE } from "@/lib/tutor/types";

const JOB = { kind: "job", job_id: "00000000-0000-4000-8000-000000000001" } as const;

const ctx: ChipContext = {
  selection: null,
  experienceCount: 4,
  bulletCount: 12,
  pageCount: 2,
  showAll: false,
};

describe("chipsFor", () => {
  it("job scope offers the job chips from the plan", () => {
    const ids = chipsFor(JOB, ctx, { red: 2, missingMust: 1 }).map((c) => c.id);
    expect(ids).toEqual(["fix_red", "cover_must", "fit_page", "top3"]);
  });

  it("job scope without a plan treats it as nothing to fix", () => {
    const ids = chipsFor(JOB, { ...ctx, pageCount: 1 }).map((c) => c.id);
    expect(ids).toEqual(["top3", "numbers"]);
  });

  it("job scope never offers the cut chip, and show-all keeps the job chips first", () => {
    const plain = chipsFor(JOB, ctx, { red: 2, missingMust: 1 }).map((c) => c.id);
    expect(plain).not.toContain("cut");
    const all = chipsFor(JOB, { ...ctx, showAll: true }, { red: 2, missingMust: 1 }).map((c) => c.id);
    expect(all.slice(0, 4)).toEqual(plain);
    expect(all).not.toContain("cut");
  });

  it("master scope uses the master chips, whatever the plan says", () => {
    expect(chipsFor(MASTER_SCOPE, ctx, { red: 2, missingMust: 1 })).toEqual(pickChips(ctx));
    expect(chipsFor(MASTER_SCOPE, ctx).map((c) => c.id)).not.toContain("fix_red");
  });

  it("master scope with a thin resume offers the master starting chips", () => {
    const ids = chipsFor(MASTER_SCOPE, { ...ctx, pageCount: 1, experienceCount: 1 }).map((c) => c.id);
    expect(ids).toEqual(["forgotten", "thin", "new_entry", "top3"]);
  });
});

describe("jobActionLine", () => {
  it("summarises each job-only action in one line", () => {
    const swap: JobOnlyTutorAction = {
      type: "swap_bullet",
      bullet_id: "b1",
      text: "Cut build time 40%",
      fact_ids: [],
      why: "Shows the outcome.",
      requirement_ids: undefined,
    };
    expect(jobActionLine(swap)).toBe("Swap a bullet. Shows the outcome.");
    expect(jobActionLine({ type: "move_section", section_id: "s1", direction: "up" })).toBe("Move a section up.");
    expect(jobActionLine({ type: "add_skill", text: "SQL", fact_ids: [] })).toBe("Add skill: SQL");
    expect(jobActionLine({ type: "set_headline", text: "Data engineer", why: "Matches the role." })).toBe(
      "New headline: Data engineer. Matches the role.",
    );
  });

  it("counts the cut targets, singular and plural", () => {
    const one: JobOnlyTutorAction = { type: "cut", targets: [{ bullet_id: "b1" }], why: "Off the page." };
    const two: JobOnlyTutorAction = { type: "cut", targets: [{ bullet_id: "b1" }, { entry_id: "e1" }], why: "Off the page." };
    const three: JobOnlyTutorAction = {
      type: "cut", targets: [{ bullet_id: "b1" }, { bullet_id: "b2" }, { entry_id: "e1" }], why: "Off the page.",
    };
    expect(jobActionLine(one)).toBe("Cut 1 bullet. Off the page.");
    expect(jobActionLine(two)).toBe("Cut 1 entry and 1 bullet. Off the page.");
    expect(jobActionLine(three)).toBe("Cut 1 entry and 2 bullets. Off the page.");
  });

  it("never doubles a period the text or reason already ends with", () => {
    expect(jobActionLine({ type: "set_headline", text: "Data engineer.", why: "Matches the role" })).toBe(
      "New headline: Data engineer. Matches the role.",
    );
  });
});
