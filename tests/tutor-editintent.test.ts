import { describe, expect, it } from "vitest";
import { asksForEdit, EDIT_CHIPS, EDIT_VERBS } from "@/lib/tutor/editIntent";
import { CHIP_IDS } from "@/lib/tutor/api-contract";

describe("asksForEdit: imperative edit verbs", () => {
  const yes = [
    "replace CardSniffer with my parking app",
    "Move VSee above Ellis Chi",
    "Delete the second bullet",
    "swap the two Lumen bullets",
    "switch to the shorter version",
    "add a bullet about the Python API",
    "put my parking app first",
    "insert a bullet about teaching",
    "remove the Campus IT entry",
    "drop the GPA line",
    "cut the second bullet",
    "reorder my bullets, most impressive first",
    "rewrite bullet two so it leads with the result",
    "change the dates to 2024",
    "update the location to Remote",
    "edit the title to Data Intern",
    "rename Trailhead to Trailhead Planner",
    "use the parking app instead",
    "apply the numbers from my notes",
  ];
  for (const text of yes) {
    it(`is true for "${text}"`, () => expect(asksForEdit(text)).toBe(true));
  }

  it("covers every edit verb in the list", () => {
    for (const verb of EDIT_VERBS) expect(asksForEdit(`${verb} it`), verb).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(asksForEdit("REPLACE CardSniffer")).toBe(true);
    expect(asksForEdit("Replace CardSniffer")).toBe(true);
  });

  it("is true for an edit verb at the start of a later sentence or clause", () => {
    expect(asksForEdit("Thanks! Now replace CardSniffer.")).toBe(true);
    expect(asksForEdit("I like the first one, but remove the second.")).toBe(true);
    expect(asksForEdit("Looks fine\nswap VSee and Ellis Chi")).toBe(true);
    expect(asksForEdit("Remove the second bullet and move the entry up")).toBe(true);
  });
});

describe("asksForEdit: polite forms", () => {
  const yes = [
    "please replace CardSniffer",
    "Please, swap the two entries",
    "can you move VSee above Ellis Chi?",
    "Can you please put VSee above Ellis Chi",
    "could you remove the Campus IT entry",
    "Could you please delete the second bullet?",
    "would you rewrite bullet two?",
    "will you add numbers to my bullets",
    "go ahead and replace it",
    "Go ahead and add a bullet about the API",
    "yes, replace it",
    "ok, drop the leadership entry",
    "sure, delete it",
    "so replace the parking bullet",
    "and now reorder the bullets",
  ];
  for (const text of yes) {
    it(`is true for "${text}"`, () => expect(asksForEdit(text)).toBe(true));
  }
});

describe("asksForEdit: questions about edits are not requests", () => {
  const no = [
    "should I replace CardSniffer?",
    "Should I replace CardSniffer with my parking app?",
    "what would you change?",
    "What would you change in the second bullet?",
    "how should I rewrite this bullet?",
    "why would I cut the GPA line?",
    "which entry should I move up?",
    "is it worth replacing CardSniffer?",
    "Do you think I should swap these?",
    "would it help to add numbers?",
    "if I replace CardSniffer, does the page still fit?",
    "could I replace CardSniffer with the parking app?",
    "can I remove the second bullet?",
    "will it look better if I cut the GPA line?",
    "should I replace CardSniffer, or keep it?",
  ];
  for (const text of no) {
    it(`is false for "${text}"`, () => expect(asksForEdit(text)).toBe(false));
  }

  it("is false for a polite question that does not ask for an edit", () => {
    expect(asksForEdit("Can you tell me what to replace?")).toBe(false);
    expect(asksForEdit("could you explain why this bullet is weak?")).toBe(false);
  });
});

describe("asksForEdit: statements, negations and hypotheticals are not requests", () => {
  const no = [
    "I think you should replace CardSniffer",
    "I want to replace CardSniffer at some point",
    "I'd swap these if they looked better",
    "Don't delete anything yet",
    "No, don't replace it",
    "Maybe replace it later",
    "Thanks, that helps a lot",
    "The second bullet is weak",
    "I replaced CardSniffer last year",
    "my parking app is the best thing I built",
    "Lumen Analytics was my first internship",
    "",
    "   ",
  ];
  for (const text of no) {
    it(`is false for ${JSON.stringify(text)}`, () => expect(asksForEdit(text)).toBe(false));
  }

  it("does not match an edit verb inside a word", () => {
    expect(asksForEdit("I solved the bug and used the cache")).toBe(false);
    expect(asksForEdit("The addition of tests helped")).toBe(false);
  });
});

describe("asksForEdit: the edit chips", () => {
  it("treats the chips that propose a bullet edit as edit requests, whatever the text", () => {
    expect(EDIT_CHIPS.has("hit_harder")).toBe(true);
    expect(EDIT_CHIPS.has("numbers")).toBe(true);
    expect(EDIT_CHIPS.has("fix_red")).toBe(true);
    expect(EDIT_CHIPS.has("cover_must")).toBe(true);
    expect(EDIT_CHIPS.has("fit_page")).toBe(true);
    expect(asksForEdit("Fix the red ones")).toBe(true);
    expect(asksForEdit("make it stronger", "hit_harder")).toBe(true);
    expect(asksForEdit("", "numbers")).toBe(true);
  });

  it("does not treat the other chips as edit requests", () => {
    for (const chip of CHIP_IDS) {
      if (EDIT_CHIPS.has(chip)) continue;
      expect(asksForEdit("what should I do?", chip), chip).toBe(false);
    }
    expect(asksForEdit("", "cut")).toBe(false);
  });

  it("still reads the text when there is no chip", () => {
    expect(asksForEdit("replace CardSniffer", undefined)).toBe(true);
    expect(asksForEdit("should I replace CardSniffer?", undefined)).toBe(false);
  });
});

describe("asksForEdit: natural phrasings (v2.5)", () => {
  const yes = [
    "let's replace CardSniffer with my parking app",
    "Let's move VSee above Ellis Chi",
    "lets swap the two entries",
    "Let us delete the second bullet",
    "I want you to move VSee above Ellis Chi",
    "I'd like you to remove the Campus IT entry",
    "I’d like you to put the parking app first",
    "I would like you to rewrite bullet two",
    "I need you to drop the GPA line",
    "please go ahead and replace CardSniffer",
    "make this my second entry",
    "Make VSee come first",
    "make the parking app the top entry",
    "swap in the parking app for CardSniffer",
    "put the parking app first",
  ];
  for (const text of yes) {
    it(`is true for "${text}"`, () => expect(asksForEdit(text)).toBe(true));
  }

  const no = [
    "let's talk about replacing CardSniffer",
    "let's not replace it yet",
    "make sure the page still fits on one sheet",
    "make certain it is a single page",
    "I want to replace CardSniffer at some point",
    "I want you to tell me what to replace?",
    "I'd like you to explain why this bullet is weak",
    "should I make this my second entry?",
    "let's see whether it fits",
  ];
  for (const text of no) {
    it(`is false for "${text}"`, () => expect(asksForEdit(text)).toBe(false));
  }

  it("make is an edit verb, but make sure and make certain are not", () => {
    expect(EDIT_VERBS.has("make")).toBe(true);
    expect(asksForEdit("make sure it fits")).toBe(false);
  });
});

describe("asksForEdit: a conditional request and its question form", () => {
  it("reads an \"if it needs it\" request as an edit request, and the question form as not one", () => {
    expect(asksForEdit("Cut a bullet from this one if it needs it.")).toBe(true);
    expect(asksForEdit("Should I cut a bullet from this one?")).toBe(false);
  });
});
