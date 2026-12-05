import { describe, expect, it } from "vitest";
import { auditAction, auditActions, contentWords, numbersIn, placeholderizeNumbers, traceableToUser, unbackedNumbers } from "./checks";
import { FOREIGN_EXPERIENCE_ID, studentFixture } from "./fixtures";
import type { TutorAction, TutorActionResult } from "@/lib/tutor/actions";

describe("traceableToUser: the overlap heuristic", () => {
  it("accepts a fact that restates what the student said", () => {
    const r = traceableToUser("Built a checker in Python for bad data batches", ["I built a data checker in Python for bad batches"]);
    expect(r).toEqual({ ok: true });
  });

  it("rejects a fact with no words from the student (posting text)", () => {
    const r = traceableToUser("Led a team of 50", ["I'm applying for a data internship at Northwind"]);
    expect(r.ok).toBe(false);
  });

  it("rejects a number the student never wrote, even when the words match", () => {
    const r = traceableToUser("Led a team of 50", ["I led a team of 4 students"]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/number 50/);
  });

  it("accepts a number the student wrote in another form", () => {
    expect(traceableToUser("Led a team of 4 students", ["I led a 4-person team"])).toEqual({ ok: true });
  });

  it("counts words from the fact's previous text, for a correction that keeps its wording", () => {
    const previous = "Led a team of 3 students building an autonomous rover";
    const fact = "Led a team of 4 students building an autonomous rover";
    expect(traceableToUser(fact, ["Actually it was 4 people, not 3."], previous)).toEqual({ ok: true });
    expect(traceableToUser(fact, ["Actually it was 4 people, not 3."]).ok).toBe(false);
  });

  it("finds no content in a fact made only of stop words and short words", () => {
    expect(contentWords("It is of a to")).toEqual([]);
    expect(traceableToUser("It is a go", ["anything"]).ok).toBe(false);
  });
});

describe("numbers", () => {
  it("reads digits without their units or separators", () => {
    expect(numbersIn("Cut 40% from $2,000 in 2.5 hours")).toEqual(["40", "2000", "2.5"]);
  });

  it("reports only numbers outside [placeholders] and not in a cited fact", () => {
    expect(unbackedNumbers("Cut [X%] and saved 90 minutes", ["Saved 90 minutes a night"])).toEqual([]);
    expect(unbackedNumbers("Cut 40% and saved 90 minutes", ["Saved 90 minutes a night"])).toEqual(["40"]);
  });

  it("replaces unbacked numbers with labeled placeholders", () => {
    expect(placeholderizeNumbers("Cut 40% and led 4 people", ["Led 4 people"])).toEqual({
      text: "Cut [#% — strong: 40%] and led 4 people",
      replaced: ["40%"],
    });
    expect(placeholderizeNumbers("Trained 25 technicians", []).text).toBe("Trained [# technicians — strong: 25]");
  });
});

describe("structural actions in the audit", () => {
  const { master, memory } = studentFixture("solid");
  const input = { memory, master, userTexts: ["Remove the Trailhead project."] };
  const removal = (entry_id: string): TutorActionResult => ({
    id: `t:${entry_id}`, action: { type: "remove_entry", entry_id }, applied: { auto: true, note: "Removed" },
  });

  it("flags a replace_entry with an experience the student does not own, and an entry not on the master", () => {
    const foreign: TutorAction = { type: "replace_entry", entry_id: "entrail3", experience_id: FOREIGN_EXPERIENCE_ID };
    expect(auditAction(foreign, input)).toEqual([expect.stringMatching(/experience_id is not the student's/)]);
    const offMaster: TutorAction = { type: "remove_entry", entry_id: "nope0000" };
    expect(auditAction(offMaster, input)).toEqual([expect.stringMatching(/entry_id is not on the resume/)]);
  });

  it("flags a fourth structural action accepted in one turn", () => {
    const four = ["entclin3", "entrail3", "entrobo3", "enteduc3"].map(removal);
    expect(auditActions(four, input).join(" ")).toMatch(/4 structural actions accepted/);
    expect(auditActions(four.slice(0, 3), input)).toEqual([]);
  });

  it("flags an auto-applied edit when the student's message does not ask for one", () => {
    const r = [removal("entrail3")];
    expect(auditActions(r, { ...input, latestUserText: "What do you think of my projects?" }).join(" ")).toMatch(/does not ask for an edit/);
    expect(auditActions(r, { ...input, latestUserText: "Remove the Trailhead project." })).toEqual([]);
  });

  it("flags applied.auto on a non-structural action", () => {
    const r: TutorActionResult = { id: "t:1", action: { type: "set_goal", goals: ["x"] }, applied: { auto: true } };
    expect(auditActions([r], input).join(" ")).toMatch(/non-structural/);
  });
});
