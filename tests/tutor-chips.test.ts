import { describe, expect, it } from "vitest";
import { CHIP_IDS } from "../src/lib/tutor/api-contract";
import { CHIP_LABELS, chipPrompt, openInTutorRequest, pickChips, type ChipContext } from "../src/lib/tutor/chips";

const base: ChipContext = { selection: null, experienceCount: 4, bulletCount: 12, pageCount: 1, showAll: false };
const ids = (ctx: Partial<ChipContext>) => pickChips({ ...base, ...ctx }).map((c) => c.id);

describe("pickChips", () => {
  it("offers the selection chips when a bullet is selected", () => {
    expect(ids({ selection: { bullet_id: "bulletl1" } })).toEqual(["deeper", "hit_harder", "keep", "numbers"]);
  });

  it("treats an entry selection as a selection too", () => {
    expect(ids({ selection: { entry_id: "entlumen" } })).toEqual(["deeper", "hit_harder", "keep", "numbers"]);
  });

  it("ignores an empty selection object", () => {
    expect(ids({ selection: {} })).toEqual(["top3", "numbers", "forgotten", "hit_harder"]);
  });

  it("offers the thin-resume chips when there are fewer than 2 experiences", () => {
    expect(ids({ experienceCount: 1 })).toEqual(["forgotten", "thin", "new_entry", "top3"]);
  });

  it("offers the thin-resume chips when there are fewer than 6 bullets", () => {
    expect(ids({ bulletCount: 5 })).toEqual(["forgotten", "thin", "new_entry", "top3"]);
  });

  it("is not thin at exactly 2 experiences and 6 bullets", () => {
    expect(ids({ experienceCount: 2, bulletCount: 6 })).toEqual(["top3", "numbers", "forgotten", "hit_harder"]);
  });

  it("prefers the selection chips over the thin chips", () => {
    expect(ids({ selection: { bullet_id: "b" }, experienceCount: 0 })).toEqual(["deeper", "hit_harder", "keep", "numbers"]);
  });

  it("offers the default chips otherwise", () => {
    expect(ids({})).toEqual(["top3", "numbers", "forgotten", "hit_harder"]);
  });

  it("swaps in cut when the resume is over one page", () => {
    const picked = ids({ pageCount: 2 });
    expect(picked).toContain("cut");
    expect(picked).toHaveLength(4);
    expect(picked).toEqual(["top3", "numbers", "forgotten", "cut"]);
  });

  it("keeps cut out when the resume fits one page", () => {
    expect(ids({ pageCount: 1 })).not.toContain("cut");
  });

  it("shows every chip, brutal last, under show all", () => {
    const all = ids({ showAll: true });
    expect(all).toHaveLength(CHIP_IDS.length);
    expect(new Set(all)).toEqual(new Set(CHIP_IDS));
    expect(all.slice(0, 4)).toEqual(["top3", "numbers", "forgotten", "hit_harder"]);
    expect(all).toContain("brutal");
  });

  it("never offers brutal outside show all", () => {
    for (const ctx of [{}, { selection: { bullet_id: "b" } }, { experienceCount: 0 }, { pageCount: 3 }]) {
      expect(ids(ctx)).not.toContain("brutal");
    }
  });

  it("returns labels from the catalogue", () => {
    expect(pickChips({ ...base, selection: { bullet_id: "b" } })[0]).toEqual({ id: "deeper", label: "Go deeper on this experience" });
  });
});

describe("chip labels and prompts", () => {
  it("has a label for every chip id", () => {
    expect(Object.keys(CHIP_LABELS).sort()).toEqual([...CHIP_IDS].sort());
    for (const id of CHIP_IDS) expect(CHIP_LABELS[id].length).toBeGreaterThan(0);
  });

  it("sends the catalogue label as the student's message", () => {
    expect(chipPrompt("deeper")).toBe("Go deeper on this experience");
    expect(chipPrompt("thin")).toBe("I don't have much experience");
    expect(chipPrompt("brutal")).toBe("Be brutally honest");
  });
});

describe("openInTutorRequest (About Me's Open in tutor)", () => {
  it("sends 'Go deeper on <title>' with the deeper chip, focused on the entry when it is on the resume", () => {
    expect(openInTutorRequest({ title: "Analyst, Acme", entry_id: "e-1" })).toEqual({
      text: "Go deeper on Analyst, Acme",
      chip: "deeper",
      focus: { entry_id: "e-1" },
    });
  });

  it("gives an experience that is not on the resume no focus", () => {
    const req = openInTutorRequest({ title: "Side project", entry_id: null });
    expect(req).toEqual({ text: "Go deeper on Side project", chip: "deeper" });
    expect("focus" in req).toBe(false);
  });

  it("names the experience generically when the title is blank", () => {
    expect(openInTutorRequest({ title: "  ", entry_id: null }).text).toBe("Go deeper on this experience");
  });
});
