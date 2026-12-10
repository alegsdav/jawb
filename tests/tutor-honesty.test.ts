import { describe, expect, it } from "vitest";
import { claimsSave, isMemoryWrite, isRejectedSave, plainSaveReason } from "@/lib/tutor/honesty";
import { MEMORY_CHANGED_EVENT } from "@/lib/tutor/aboutMeTree";
import { refreshesMemory, toUIMessage, type StoredMessage } from "@/lib/tutor/useTutor";
import type { TutorActionResult } from "@/lib/tutor/actions";

describe("claimsSave: first-person saves and saves to About Me", () => {
  it.each([
    "I've added that to your About Me.",
    "I added Python to your experience.",
    "I just saved that fact.",
    "I'll remember that you led the team.",
    "I have remembered your tutoring hours.",
    "Noted that you mentor juniors.",
    "Saved to your About Me.",
    "Added to your experiences.",
  ])("counts as a claim: %s", (text) => {
    expect(claimsSave(text)).toBe(true);
  });

  it.each([
    "You saved 400+ hours of support work on the resume.",
    "I've suggested a rewrite you can apply.",
    "I've added a suggested version of the bullet below.",
    "Here's a version you can apply.",
    "I remember you mentioned Python.",
    "Added Stanford to Education.",
    "Your Lumen bullet is strong.",
  ])("is not a claim (resume content, a suggestion or a plain statement): %s", (text) => {
    expect(claimsSave(text)).toBe(false);
  });
});

describe("plainSaveReason: the student's words for a refused save", () => {
  it("a fact that is not from the student's words", () => {
    expect(plainSaveReason("not from the student's words: only 30% of its words come from the student's messages")).toContain(
      "didn't match what you said closely enough",
    );
  });

  it("a schema error", () => {
    expect(plainSaveReason("schema: Required")).toContain("the details didn't come through clearly");
  });

  it("an id that is not the student's", () => {
    expect(plainSaveReason("fact_id is not the student's")).toContain("isn't in your About Me");
  });

  it("a failed write on our side", () => {
    expect(plainSaveReason("could not save")).toContain("the save failed on our side");
  });

  it("anything else gets the generic line, and never the raw reason", () => {
    const out = plainSaveReason("some internal detail");
    expect(out).toContain("didn't check out");
    expect(out).not.toContain("internal detail");
  });
});

describe("memory writes", () => {
  it("the five memory-writing actions are memory writes; the display and structural ones are not", () => {
    for (const name of ["save_fact", "update_fact", "link_fact", "create_experience", "set_goal", "save_skill"]) expect(isMemoryWrite(name)).toBe(true);
    for (const name of ["propose_edit", "show_examples", "ask_question", "add_entry", "edit_entry"]) expect(isMemoryWrite(name)).toBe(false);
  });

  it("a refused save is told apart from an accepted action by its shape", () => {
    expect(isRejectedSave({ id: "x", rejected: { name: "save_fact", reason: "r" } })).toBe(true);
    expect(isRejectedSave({ id: "x", action: { type: "set_goal", goals: [] } } as never)).toBe(false);
  });

  it("the About Me refresh is due after a live memory write, not after a display action", () => {
    const result = (type: string) => ({ id: type, action: { type, goals: [] } }) as unknown as TutorActionResult;
    expect(refreshesMemory([result("save_fact")])).toBe(true);
    expect(refreshesMemory([result("set_goal")])).toBe(true);
    expect(refreshesMemory([result("propose_edit")])).toBe(false);
    expect(refreshesMemory([])).toBe(false);
  });

  it("the event About Me listens for is the one the refresh sends", () => {
    expect(MEMORY_CHANGED_EVENT).toBe("tutor:memory-changed");
  });

  it("a stored refused save becomes its own part on reload, in order with the accepted actions", () => {
    const stored: StoredMessage = {
      id: "m1",
      role: "assistant",
      content: "Okay.",
      created_at: "2026-11-30T10:00:00.000Z",
      actions: [
        { id: "m1:rejected:0", rejected: { name: "save_fact", reason: "it didn't match" } },
        { id: "m1:call-2", action: { type: "ask_question", question: "Which one?", chips: [] } } as never,
      ],
    };
    const parts = toUIMessage(stored).parts;
    expect(parts.map((p) => p.type)).toEqual(["text", "data-rejected", "data-action"]);
  });
});
