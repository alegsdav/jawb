import { describe, expect, it } from "vitest";
import type { TutorActionResult } from "@/lib/tutor/actions";
import { autoArrivals } from "@/lib/tutor/useTutor";

// A live structural action the server marked for the client to apply on arrival.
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
});
