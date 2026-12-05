import { describe, expect, it } from "vitest";
import { CHIP_IDS } from "../src/lib/tutor/api-contract";
import { CHIP_LABELS, JOB_CHIP_IDS, chipPrompt, openInTutorRequest, pickChips, pickJobChips, type ChipContext } from "../src/lib/tutor/chips";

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

  it("shows every master chip, brutal last, under show all", () => {
    const all = ids({ showAll: true });
    const jobIds: readonly string[] = JOB_CHIP_IDS;
    const masterIds = CHIP_IDS.filter((id) => !jobIds.includes(id));
    expect(all).toHaveLength(masterIds.length);
    expect(new Set(all)).toEqual(new Set(masterIds));
    expect(all.slice(0, 4)).toEqual(["top3", "numbers", "forgotten", "hit_harder"]);
    expect(all).toContain("brutal");
  });

  it("never returns a job chip, including under show all and in every state", () => {
    const states: Partial<ChipContext>[] = [
      {},
      { selection: { bullet_id: "b" } },
      { experienceCount: 0 },
      { pageCount: 3 },
      { showAll: true },
      { showAll: true, selection: { entry_id: "e" }, pageCount: 2 },
    ];
    for (const ctx of states) {
      for (const id of ids(ctx)) expect(JOB_CHIP_IDS).not.toContain(id);
    }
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

describe("pickJobChips", () => {
  const job = (plan: { red: number; missingMust: number }, ctx: Partial<ChipContext> = {}) =>
    pickJobChips({ ...base, ...ctx, plan }).map((c) => c.id);

  it("offers fix_red and cover_must when there are red bullets and missing must-haves", () => {
    expect(job({ red: 2, missingMust: 1 })).toEqual(["fix_red", "cover_must", "top3", "numbers"]);
  });

  it("drops fix_red when no bullet is red, and cover_must when no must-have is missing", () => {
    expect(job({ red: 0, missingMust: 1 })).toEqual(["cover_must", "top3", "numbers"]);
    expect(job({ red: 2, missingMust: 0 })).toEqual(["fix_red", "top3", "numbers"]);
  });

  it("adds fit_page when the job copy is over one page", () => {
    expect(job({ red: 1, missingMust: 1 }, { pageCount: 2 })).toEqual(["fix_red", "cover_must", "fit_page", "top3"]);
  });

  it("fills from the selection chips when a bullet is selected", () => {
    expect(job({ red: 1, missingMust: 0 }, { selection: { bullet_id: "b" } })).toEqual(["fix_red", "hit_harder", "numbers", "keep"]);
  });

  it("caps the list at four chips", () => {
    expect(job({ red: 1, missingMust: 1 }, { pageCount: 2, selection: { bullet_id: "b" } })).toHaveLength(4);
  });

  it("appends every chip not yet in the list under show all, except the master's cut", () => {
    const all = job({ red: 1, missingMust: 0 }, { showAll: true });
    expect(new Set(all)).toEqual(new Set(CHIP_IDS.filter((id) => id !== "cut")));
    expect(all.slice(0, 2)).toEqual(["fix_red", "top3"]);
  });

  it("returns labels from the catalogue", () => {
    expect(pickJobChips({ ...base, plan: { red: 1, missingMust: 1 } })[0]).toEqual({ id: "fix_red", label: "Fix the red ones" });
  });
});
