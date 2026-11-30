import { describe, expect, it } from "vitest";
import {
  createRequestSequencer,
  hasNewFact,
  buildTree,
  remapIds,
  temporaryIdsIn,
  type ExperienceNode,
} from "@/lib/tutor/aboutMeTree";
import { FIXTURE_MEMORY } from "@/lib/tutor/fixtures";

describe("createRequestSequencer", () => {
  it("numbers requests upward from 1", () => {
    const s = createRequestSequencer();
    expect([s.next(), s.next(), s.next()]).toEqual([1, 2, 3]);
  });

  it("treats only the newest request as latest", () => {
    const s = createRequestSequencer();
    const a = s.next();
    expect(s.isLatest(a)).toBe(true);
    const b = s.next();
    expect(s.isLatest(a)).toBe(false);
    expect(s.isLatest(b)).toBe(true);
  });

  it("a slow older response is ignored when a newer request was issued after it", () => {
    // Edit A is sent, edit B is sent, B answers first, then A answers late.
    const s = createRequestSequencer();
    const a = s.next();
    const b = s.next();
    const applied: string[] = [];
    if (s.isLatest(b)) applied.push("B"); // B arrives first and is newest: applied
    if (s.isLatest(a)) applied.push("A"); // A arrives late: must not overwrite B
    expect(applied).toEqual(["B"]);
  });

  it("a response is applied when nothing newer has been issued since", () => {
    const s = createRequestSequencer();
    const a = s.next();
    expect(s.isLatest(a)).toBe(true);
  });
});

describe("temporary ids", () => {
  it("finds the distinct tmp- ids in an operation, at any depth", () => {
    const op = {
      op: "fact.upsert",
      fact: { text: "x", experience_id: "tmp-abc12345" },
      nested: [{ id: "tmp-zz99" }, { id: "tmp-abc12345" }],
    };
    expect(temporaryIdsIn(op).sort()).toEqual(["tmp-abc12345", "tmp-zz99"]);
  });

  it("ignores real uuids and text that merely contains tmp-", () => {
    expect(temporaryIdsIn({ id: "00000000-0000-4000-8000-000000000201", text: "tmp-looking words" })).toEqual([]);
  });

  it("swaps tmp ids for server ids in a request body", () => {
    const op = { op: "fact.upsert", fact: { text: "x", experience_id: "tmp-abc12345" } };
    const out = remapIds(op, new Map([["tmp-abc12345", "00000000-0000-4000-8000-000000000999"]]));
    expect(out).toEqual({ op: "fact.upsert", fact: { text: "x", experience_id: "00000000-0000-4000-8000-000000000999" } });
    expect(op.fact.experience_id).toBe("tmp-abc12345"); // the input is not mutated
  });

  it("returns the value unchanged when there is nothing to map", () => {
    const op = { op: "profile", goals: ["a"] };
    expect(remapIds(op, new Map())).toBe(op);
  });
});

describe("hasNewFact", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const withFacts = (facts: typeof FIXTURE_MEMORY.facts) => {
    const tree = buildTree({ ...FIXTURE_MEMORY, facts }, now);
    const work = tree.find((n) => n.type === "folder" && n.id === "work");
    return (work as { children: ExperienceNode[] }).children[0];
  };

  it("is true for an experience holding a tutor fact from the last 24 hours", () => {
    const fresh = FIXTURE_MEMORY.facts.map((f) =>
      f.experience_id === "00000000-0000-4000-8000-000000000201" && f.source === "resume"
        ? { ...f, source: "tutor" as const, created_at: "2026-11-30T06:00:00.000Z" }
        : f,
    );
    expect(hasNewFact(withFacts(fresh))).toBe(true);
  });

  it("is false when the only tutor fact is older than 24 hours", () => {
    const old = FIXTURE_MEMORY.facts.map((f) =>
      f.experience_id === "00000000-0000-4000-8000-000000000201" && f.source === "resume"
        ? { ...f, source: "tutor" as const, created_at: "2026-11-01T06:00:00.000Z" }
        : f,
    );
    expect(hasNewFact(withFacts(old))).toBe(false);
  });
});
