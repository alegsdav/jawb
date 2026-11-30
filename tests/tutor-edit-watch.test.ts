import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditWatch, isMaterial, numbersChanged, snapshotEntries, wordsChanged, type EntrySnapshot, type MaterialChange } from "@/lib/tutor/editWatch";
import { tutorConfig } from "@/lib/tutor/config";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";

const CFG = tutorConfig({});
const IDLE = CFG.editIdleMs;

describe("wordsChanged", () => {
  it("counts the words removed plus the words added", () => {
    expect(wordsChanged("Built the data pipeline", "Built the data pipeline")).toBe(0);
    expect(wordsChanged("Built the data pipeline", "Built the pipeline")).toBe(1);
    // "a" is shared: 2 words out ("led", "team"), 4 in ("built", "dashboard", "for", "finance").
    expect(wordsChanged("led a team", "built a dashboard for finance")).toBe(2 + 4);
  });

  it("a typo fix counts 2 (one word out, one in)", () => {
    expect(wordsChanged("Managed the recieve queue", "Managed the receive queue")).toBe(2);
  });

  it("ignores case and edge punctuation", () => {
    expect(wordsChanged("Built tooling.", "built tooling")).toBe(0);
  });

  it("an empty side counts every word of the other", () => {
    expect(wordsChanged("", "three new words")).toBe(3);
    expect(wordsChanged("two words", "")).toBe(2);
  });
});

describe("numbersChanged", () => {
  it("a number added, removed or changed is a change", () => {
    expect(numbersChanged("Served users", "Served 1,000 users")).toBe(true);
    expect(numbersChanged("Cut time by 40%", "Cut time by 45%")).toBe(true);
    expect(numbersChanged("Served 1,000 users", "Served users")).toBe(true);
  });

  it("the same number written differently is not a change", () => {
    expect(numbersChanged("Reached 2,000 members", "Reached 2000 members")).toBe(false);
    expect(numbersChanged("no digits", "still no digits")).toBe(false);
  });
});

describe("isMaterial", () => {
  it("a typo is not material", () => {
    expect(isMaterial("Managed the recieve queue", "Managed the receive queue", CFG)).toBe(false);
  });

  it("three or more words changed is material", () => {
    expect(isMaterial("Built tooling", "Built tooling for the finance team", CFG)).toBe(true);
  });

  it("any number change is material, however few words moved", () => {
    expect(isMaterial("Cut build time by 40% for the team", "Cut build time by 45% for the team", CFG)).toBe(true);
  });

  it("identical texts are not material", () => {
    expect(isMaterial("same", "same", CFG)).toBe(false);
  });

  it("the word threshold comes from config", () => {
    const strict = { materialMinChangedWords: 1 };
    expect(isMaterial("Managed the recieve queue", "Managed the receive queue", strict)).toBe(true);
  });
});

describe("snapshotEntries", () => {
  it("lists every entry of the master with its bullets' ids and texts", () => {
    const snaps = snapshotEntries(FIXTURE_MASTER);
    expect(snaps.length).toBeGreaterThan(0);
    for (const s of snaps) {
      expect(s.entry_id).toBeTruthy();
      for (const b of s.bullets) {
        expect(b.bullet_id).toBeTruthy();
        expect(typeof b.text).toBe("string");
      }
    }
  });
});

/** One entry with one bullet, texts as given. */
const snap = (text: string, entry = "E1", bullet = "B1"): EntrySnapshot[] => [
  { entry_id: entry, bullets: [{ bullet_id: bullet, text }] },
];

describe("EditWatch timing", () => {
  let now = 0;
  let fired: MaterialChange[];
  let watch: EditWatch;

  beforeEach(() => {
    vi.useFakeTimers();
    now = 1_000_000;
    fired = [];
    watch = new EditWatch(CFG, (c) => fired.push(c), () => now);
  });
  afterEach(() => {
    watch.dispose();
    vi.useRealTimers();
  });

  it("opening a resume is not an edit: the first snapshot only sets the baseline", () => {
    watch.update(snap("Built a data pipeline for the finance team"));
    vi.advanceTimersByTime(IDLE * 3);
    expect(fired).toEqual([]);
  });

  it("a material change fires once, after the entry has been idle for editIdleMs", () => {
    watch.update(snap("Built tooling"));
    watch.update(snap("Built tooling for the finance team"));
    vi.advanceTimersByTime(IDLE - 1);
    expect(fired).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual([
      { entry_id: "E1", bullets: [{ bullet_id: "B1", text: "Built tooling for the finance team" }] },
    ]);
  });

  it("typing never fires: every keystroke restarts the idle timer", () => {
    let text = "Built";
    watch.update(snap(text));
    const words = ["tooling", "for", "the", "finance", "team", "and", "more"];
    for (const w of words) {
      vi.advanceTimersByTime(IDLE - 1000);
      text = `${text} ${w}`;
      watch.update(snap(text));
    }
    vi.advanceTimersByTime(IDLE - 1);
    expect(fired).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fired).toHaveLength(1);
    expect(fired[0].bullets[0].text).toBe(text);
  });

  it("a typo never fires", () => {
    watch.update(snap("Managed the recieve queue"));
    watch.update(snap("Managed the receive queue"));
    vi.advanceTimersByTime(IDLE * 3);
    expect(fired).toEqual([]);
  });

  it("small edits accumulate against the last checked text until they add up to material", () => {
    watch.update(snap("Built tooling"));
    watch.update(snap("Built tooling for"));
    vi.advanceTimersByTime(IDLE);
    expect(fired).toEqual([]);
    watch.update(snap("Built tooling for the finance team"));
    vi.advanceTimersByTime(IDLE);
    expect(fired).toHaveLength(1);
  });

  it("at most once per change: the same text is not reported again", () => {
    watch.update(snap("Built tooling"));
    watch.update(snap("Built tooling for the finance team"));
    vi.advanceTimersByTime(IDLE);
    vi.advanceTimersByTime(IDLE * 3);
    watch.update(snap("Built tooling for the finance team"));
    vi.advanceTimersByTime(IDLE * 3);
    expect(fired).toHaveLength(1);
  });

  it("reports only the bullets that changed, not the whole entry", () => {
    const two = (b1: string, b2: string): EntrySnapshot[] => [
      {
        entry_id: "E1",
        bullets: [
          { bullet_id: "B1", text: b1 },
          { bullet_id: "B2", text: b2 },
        ],
      },
    ];
    watch.update(two("Unchanged bullet text here", "Built tooling"));
    watch.update(two("Unchanged bullet text here", "Built tooling for the finance team"));
    vi.advanceTimersByTime(IDLE);
    expect(fired[0].bullets).toEqual([{ bullet_id: "B2", text: "Built tooling for the finance team" }]);
  });

  it("a new entry counts its bullets as changed from nothing", () => {
    watch.update(snap("Existing bullet text"));
    watch.update([...snap("Existing bullet text"), { entry_id: "E2", bullets: [{ bullet_id: "B9", text: "Brand new bullet about things" }] }]);
    vi.advanceTimersByTime(IDLE);
    expect(fired).toEqual([{ entry_id: "E2", bullets: [{ bullet_id: "B9", text: "Brand new bullet about things" }] }]);
  });

  it("the tutor's own Apply is not re-checked", () => {
    watch.update(snap("Built tooling"));
    watch.suppress(["B1"]);
    watch.update(snap("Built tooling for the finance team and more"));
    vi.advanceTimersByTime(IDLE * 2);
    expect(fired).toEqual([]);
  });

  it("a suppression lapses after its window: a later student edit is checked", () => {
    watch.update(snap("Built tooling"));
    watch.suppress(["B1"]);
    now += 60_000;
    watch.update(snap("Built tooling for the finance team and more"));
    vi.advanceTimersByTime(IDLE);
    expect(fired).toHaveLength(1);
  });

  it("a null resume changes nothing", () => {
    watch.update(snap("Built tooling"));
    watch.update(null);
    watch.update(snap("Built tooling for the finance team"));
    vi.advanceTimersByTime(IDLE);
    expect(fired).toHaveLength(1);
  });

  it("dispose cancels pending timers and the next update starts from a new baseline", () => {
    watch.update(snap("Built tooling"));
    watch.update(snap("Built tooling for the finance team"));
    watch.dispose();
    vi.advanceTimersByTime(IDLE * 2);
    expect(fired).toEqual([]);
    watch.update(snap("Built tooling for the finance team"));
    vi.advanceTimersByTime(IDLE * 2);
    expect(fired).toEqual([]);
  });

  it("a number change fires even when few words moved", () => {
    watch.update(snap("Cut build time by 40% on the team"));
    watch.update(snap("Cut build time by 45% on the team"));
    vi.advanceTimersByTime(IDLE);
    expect(fired).toHaveLength(1);
  });
});
