import { describe, expect, it } from "vitest";
import {
  EMPTY_DRAFT, clearDraft, isEmptyDraft, readDraft, writeDraft, type AddJobDraft, type DraftStorage,
} from "@/lib/addJobDraft";

/** A fake Storage: a plain map, with optional throwing behaviour. */
function fakeStorage(opts: { throwOn?: "get" | "set" | "remove" | "all" } = {}): DraftStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  const boom = (op: string) => {
    if (opts.throwOn === "all" || opts.throwOn === op) throw new Error("blocked");
  };
  return {
    map,
    getItem: (k) => {
      boom("get");
      return map.has(k) ? map.get(k)! : null;
    },
    setItem: (k, v) => {
      boom("set");
      map.set(k, String(v));
    },
    removeItem: (k) => {
      boom("remove");
      map.delete(k);
    },
  };
}

const draft: AddJobDraft = { mode: "paste", input: "", link: "https://jobs.example.com/1", desc: "Build things" };

describe("add-job draft storage", () => {
  it("round-trips a draft under its key", () => {
    const s = fakeStorage();
    writeDraft("jawb:addjob:dashboard", draft, s);
    expect(readDraft("jawb:addjob:dashboard", s)).toEqual(draft);
  });

  it("keeps the dashboard and sidebar drafts apart", () => {
    const s = fakeStorage();
    writeDraft("jawb:addjob:dashboard", draft, s);
    writeDraft("jawb:addjob:sidebar", { ...EMPTY_DRAFT, input: "side" }, s);
    expect(readDraft("jawb:addjob:dashboard", s)).toEqual(draft);
    expect(readDraft("jawb:addjob:sidebar", s)?.input).toBe("side");
  });

  it("returns null when nothing is stored", () => {
    expect(readDraft("k", fakeStorage())).toBeNull();
  });

  it("clears the stored draft", () => {
    const s = fakeStorage();
    writeDraft("k", draft, s);
    clearDraft("k", s);
    expect(readDraft("k", s)).toBeNull();
    expect(s.map.has("k")).toBe(false);
  });

  it("ignores garbage and wrongly shaped values", () => {
    const cases = [
      "not json",
      "null",
      "42",
      '"text"',
      "[]",
      JSON.stringify({ mode: "two", input: "", link: "", desc: "" }),
      JSON.stringify({ mode: "one", input: 3, link: "", desc: "" }),
      JSON.stringify({ mode: "one", input: "", link: null, desc: "" }),
      JSON.stringify({ mode: "one", input: "", link: "" }),
    ];
    for (const raw of cases) {
      const s = fakeStorage();
      s.map.set("k", raw);
      expect(readDraft("k", s)).toBeNull();
    }
  });

  it("keeps only the typed fields when reading", () => {
    const s = fakeStorage();
    s.map.set("k", JSON.stringify({ mode: "one", input: "x", link: "", desc: "", extra: "ignored" }));
    expect(readDraft("k", s)).toEqual({ mode: "one", input: "x", link: "", desc: "" });
  });

  it("treats a missing storage as no persistence", () => {
    expect(readDraft("k", null)).toBeNull();
    expect(() => writeDraft("k", draft, null)).not.toThrow();
    expect(() => clearDraft("k", null)).not.toThrow();
  });

  it("survives storage that throws on every access", () => {
    const s = fakeStorage({ throwOn: "all" });
    expect(readDraft("k", s)).toBeNull();
    expect(() => writeDraft("k", draft, s)).not.toThrow();
    expect(() => clearDraft("k", s)).not.toThrow();
  });

  it("survives a failing write (quota) while reads still work", () => {
    const s = fakeStorage({ throwOn: "set" });
    expect(() => writeDraft("k", draft, s)).not.toThrow();
    expect(readDraft("k", s)).toBeNull();
  });

  it("recognises an empty draft", () => {
    expect(isEmptyDraft(EMPTY_DRAFT)).toBe(true);
    expect(isEmptyDraft({ ...EMPTY_DRAFT, mode: "paste" })).toBe(false);
    expect(isEmptyDraft({ ...EMPTY_DRAFT, desc: " " })).toBe(false);
  });
});
