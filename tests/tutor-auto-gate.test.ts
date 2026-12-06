import { describe, expect, it } from "vitest";
import type { TutorActionResult } from "@/lib/tutor/actions";
import { autoArrivals, isLegacyHeadline, legacyHeadlineLine } from "@/lib/tutor/useTutor";

const autoRemove = (id: string): TutorActionResult =>
  ({ id, action: { type: "remove_bullet", bullet_id: "bulletl1" }, applied: { auto: true } }) as unknown as TutorActionResult;
const plainSave = (id: string): TutorActionResult =>
  ({ id, action: { type: "save_fact", text: "Knows SQL" }, applied: {} }) as unknown as TutorActionResult;

describe("live auto structural actions are applied only during a turn of this pane", () => {
  it("applies an auto structural action that arrives during the pane's own turn", () => {
    expect(autoArrivals([autoRemove("a1")], true).map((r) => r.id)).toEqual(["a1"]);
  });

  it("never applies one that arrives with no turn in flight (another tab's turn, a remount)", () => {
    expect(autoArrivals([autoRemove("a1")], false)).toEqual([]);
  });

  it("still ignores results that are not auto structural actions", () => {
    expect(autoArrivals([plainSave("f1"), autoRemove("a2")], true).map((r) => r.id)).toEqual(["a2"]);
  });

  it("ignores a stored set_headline action from before the feature was removed", () => {
    const stored = { id: "h1", action: { type: "set_headline", text: "Data analyst", why: "Matches" }, applied: { auto: true } } as unknown as TutorActionResult;
    expect(autoArrivals([stored, autoRemove("a3")], true).map((r) => r.id)).toEqual(["a3"]);
  });
});

describe("a set_headline action stored before headlines were removed", () => {
  const headline = (applied: object | undefined) =>
    ({ id: "h1", action: { type: "set_headline", text: "Data analyst", why: "Matches" }, applied }) as unknown as TutorActionResult;

  it("shows its saved note when it was applied", () => {
    expect(legacyHeadlineLine(headline({ auto: true, note: "Set the headline" }))).toBe("Edited this copy: Set the headline");
  });

  it("shows nothing when it was only suggested", () => {
    expect(isLegacyHeadline(headline(undefined))).toBe(true);
    expect(legacyHeadlineLine(headline(undefined))).toBeNull();
  });

  it("leaves every other action to the normal rows", () => {
    expect(isLegacyHeadline(autoRemove("a4"))).toBe(false);
    expect(legacyHeadlineLine(autoRemove("a4"))).toBeNull();
  });
});
