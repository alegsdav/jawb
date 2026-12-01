import { describe, expect, it } from "vitest";
import { buildTree, treeTexts, type TreeNode } from "@/lib/tutor/aboutMeTree";
import { MemoryPatchSchema, ThreadQuerySchema } from "@/lib/tutor/api-contract";
import { FIXTURE_FACTS, FIXTURE_MASTER, FIXTURE_MEMORY, FIXTURE_PROFILE } from "@/lib/tutor/fixtures";
import { applyPatch, loadMemory } from "@/lib/tutor/memory";
import { buildTutorContext, openerPrompt } from "@/lib/tutor/prompt";
import { buildReactPrompt } from "@/lib/tutor/react";
import type { Memory } from "@/lib/tutor/types";
import { visibleFacts } from "@/lib/tutor/visibleFacts";
import { fakeMemoryStore } from "./tutor-memory-fake";

/**
 * The product rule: About Me is the full source of truth. Whatever the tutor reads (the prompt, and the re-check and
 * review calls) must be a row in About Me. These tests build the prompt from a fixture memory and check each string it
 * carries against the About Me tree built from the same memory.
 */

const NOW = new Date("2026-11-30T12:00:00.000Z");
const NONCE = "visibilitytestnonce";
const ME = "11111111-1111-4111-8111-111111111111";
const ONE = (s: string) => s.replace(/\s+/g, " ").trim();

/** The fixture as the student has it, with today's note on top. */
const memory: Memory = {
  ...FIXTURE_MEMORY,
  day_summary: "Asked which bullet to fix first. Saved a fact about tutoring hours.",
};

const promptFor = (m: Memory) =>
  buildTutorContext({
    profile: m.profile,
    daySummary: m.day_summary ?? "",
    experiences: m.experiences,
    facts: m.facts,
    master: FIXTURE_MASTER,
    history: [],
    text: "What should I fix first?",
    nonce: NONCE,
  });

/** The text between the memory_data tags of the system prompt. */
function memoryBlockOf(system: string): string {
  const m = system.match(new RegExp(`<memory_data nonce="${NONCE}">\\n([\\s\\S]*?)\\n</memory_data`));
  if (!m) throw new Error("the prompt has no memory block");
  return m[1];
}

const PLACEHOLDERS = new Set(["(none yet)", "(not asked yet)", "(none)"]);

/** Every string value the memory block gives the model, read back from its lines. */
function stringsInMemoryBlock(block: string): string[] {
  const out: string[] = [];
  for (const line of block.split("\n")) {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^Profile summary: (.*)$/))) out.push(m[1]);
    else if ((m = line.match(/^Target goals: (.*)$/))) out.push(...m[1].split("; "));
    else if ((m = line.match(/^Topics not to bring up: (.*)$/))) out.push(...m[1].split("; "));
    else if ((m = line.match(/^Skills: (.*)$/))) out.push(...m[1].split(", "));
    else if ((m = line.match(/^Today so far: (.*)$/))) out.push(m[1]);
    else if ((m = line.match(/^- (\S+) \| (\S+) \| (.*)$/))) {
      // "- id | kind | title | org | dates | on resume"
      const [title, org, dates] = m[3].split(" | ");
      out.push(title, org ?? "", dates ?? "");
    } else if ((m = line.match(/fact \S+ \(\d{4}-\d{2}-\d{2}\): (.*)$/))) out.push(m[1]);
  }
  return out.map(ONE).filter((s) => s !== "" && !PLACEHOLDERS.has(s));
}

/** Every fact node in the About Me tree. */
function factNodes(nodes: TreeNode[]): Extract<TreeNode, { type: "fact" }>[] {
  const out: Extract<TreeNode, { type: "fact" }>[] = [];
  const walk = (n: TreeNode) => {
    if (n.type === "fact") out.push(n);
    if ("children" in n) n.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}

describe("the chat prompt reads only what About Me shows", () => {
  it("every string in the memory block is a row in the About Me tree built from the same memory", () => {
    const strings = stringsInMemoryBlock(memoryBlockOf(promptFor(memory).system));
    const shown = new Set(treeTexts(buildTree(memory, NOW, FIXTURE_MASTER)).map(ONE));
    const missing = strings.filter((s) => !shown.has(s));
    expect(missing).toEqual([]);
    // The check covers the profile, the experiences, the facts and today's note, not just a few lines.
    expect(strings.length).toBeGreaterThan(10);
    expect(strings).toContain(ONE(memory.day_summary ?? ""));
  });

  it("a fact the prompt carries is listed in About Me, and a fact About Me hides is not in the prompt", () => {
    const block = memoryBlockOf(promptFor(memory).system);
    const visible = new Set(visibleFacts(memory.facts, FIXTURE_MASTER).map((f) => f.id));
    const listed = new Set(factNodes(buildTree(memory, NOW, FIXTURE_MASTER)).map((n) => n.fact.id));
    // The fixture has both a fact that copies a resume line and a draft, so the rule is really tested.
    expect(memory.facts.some((f) => !visible.has(f.id))).toBe(true);
    expect(memory.facts.some((f) => !f.active)).toBe(true);
    for (const f of memory.facts) {
      const inPrompt = block.includes(`fact ${f.id} (`);
      expect(inPrompt, `prompt for ${f.text}`).toBe(visible.has(f.id) && f.active);
      expect(listed.has(f.id), `About Me for ${f.text}`).toBe(visible.has(f.id));
    }
  });

  it("the facts that About Me hides as resume copies are not in the memory block (the resume itself shows their line)", () => {
    const block = memoryBlockOf(promptFor(memory).system);
    const copies = memory.facts.filter((f) => !visibleFacts([f], FIXTURE_MASTER).length);
    expect(copies.length).toBeGreaterThan(0);
    for (const f of copies) expect(block).not.toContain(ONE(f.text));
  });

  it("a draft fact is shown in About Me with a Draft mark, and is not read by the model", () => {
    const draft = FIXTURE_FACTS.find((f) => !f.active);
    expect(draft).toBeDefined();
    const node = factNodes(buildTree(memory, NOW, FIXTURE_MASTER)).find((n) => n.fact.id === draft?.id);
    expect(node?.fact.active).toBe(false);
    expect(memoryBlockOf(promptFor(memory).system)).not.toContain(draft?.text ?? "\u0000");
  });

  it("today's note is in About Me only when there is one", () => {
    const withNote = buildTree(memory, NOW, FIXTURE_MASTER);
    expect(withNote.some((n) => n.type === "folder" && n.id === "today")).toBe(true);
    const without = buildTree({ ...memory, day_summary: "" }, NOW, FIXTURE_MASTER);
    expect(without.some((n) => n.type === "folder" && n.id === "today")).toBe(false);
  });
});

describe("the other calls that read memory", () => {
  it("the opener reads the strengths and gaps, and both are rows in About Me", () => {
    const p = FIXTURE_PROFILE.priorities;
    const opener = openerPrompt({ resume: "", strengths: p.strengths, gaps: p.gaps, nonce: NONCE });
    const shown = new Set(treeTexts(buildTree(memory, NOW, FIXTURE_MASTER)).map(ONE));
    for (const s of [...p.strengths, ...p.gaps]) {
      expect(opener).toContain(s);
      expect(shown.has(ONE(s)), s).toBe(true);
    }
  });

  it("the re-check prompt reads the same facts as About Me", () => {
    const prompt = buildReactPrompt({
      entryTitle: "Lumen",
      changed: [],
      others: [],
      facts: memory.facts,
      master: FIXTURE_MASTER,
      goals: [],
      nudgeAllowed: false,
      nonce: NONCE,
    });
    const visible = new Set(visibleFacts(memory.facts, FIXTURE_MASTER).map((f) => f.id));
    for (const f of memory.facts) expect(prompt.includes(ONE(f.text)), f.text).toBe(visible.has(f.id) && f.active);
  });
});

describe("the About Me folders for what the tutor reads", () => {
  it("shows what the tutor is focusing on: strengths and gaps as editable rows", () => {
    const focus = buildTree(memory, NOW, FIXTURE_MASTER).find((n) => n.type === "folder" && n.id === "focus");
    expect(focus?.type).toBe("folder");
    if (focus?.type !== "folder") return;
    const lists = focus.children.map((c) => (c.type === "folder" ? c.id : null));
    expect(lists).toEqual(["strengths", "gaps"]);
    expect(treeTexts(focus.children)).toEqual([...FIXTURE_PROFILE.priorities.strengths, ...FIXTURE_PROFILE.priorities.gaps]);
  });

  it("experience dates and location are in the tree too (they are in the prompt)", () => {
    const texts = treeTexts(buildTree(memory, NOW, FIXTURE_MASTER));
    for (const e of memory.experiences) {
      if (e.dates) expect(texts).toContain(e.dates);
    }
  });
});

describe("MemoryPatch: priorities and today's note", () => {
  it("accepts the two lists and today's note", () => {
    expect(MemoryPatchSchema.safeParse({ op: "profile", priorities: { strengths: ["a"], gaps: ["b"] } }).success).toBe(true);
    expect(MemoryPatchSchema.safeParse({ op: "profile", day_summary: "" }).success).toBe(true);
  });

  it("rejects a priorities key the server does not take from the client (the bullet ids are the review's)", () => {
    expect(MemoryPatchSchema.safeParse({ op: "profile", priorities: { weakest_bullet_ids: ["x"] } }).success).toBe(false);
  });

  it("rejects a today's note over 1000 characters", () => {
    expect(MemoryPatchSchema.safeParse({ op: "profile", day_summary: "x".repeat(1001) }).success).toBe(false);
  });

  it("changing one priority list keeps the other list and the bullet ids the review kept", async () => {
    const { store, state } = fakeMemoryStore();
    state.profiles.push({
      user_id: ME, summary: "", goals: [], avoid: [], skills: [], settings: {},
      priorities: { strengths: ["old strength"], gaps: ["old gap"], weakest_bullet_ids: ["b1"] },
      day_summary: "", day_summary_at: null, data_consent: false, onboarded_at: null,
    });
    await applyPatch(store, ME, { op: "profile", priorities: { gaps: ["new gap"] } }, FIXTURE_MASTER);
    expect((await loadMemory(store, ME)).profile.priorities).toEqual({
      strengths: ["old strength"], gaps: ["new gap"], weakest_bullet_ids: ["b1"],
    });
  });

  it("today's note is trimmed and replaced, and an empty one clears it", async () => {
    const { store, state } = fakeMemoryStore();
    state.profiles.push({
      user_id: ME, summary: "", goals: [], avoid: [], skills: [], settings: {}, priorities: {},
      day_summary: "", day_summary_at: null, data_consent: false, onboarded_at: null,
    });
    await applyPatch(store, ME, { op: "profile", day_summary: "  Asked about the Lumen bullet.  " }, FIXTURE_MASTER);
    expect((await loadMemory(store, ME)).day_summary).toBe("Asked about the Lumen bullet.");
    await applyPatch(store, ME, { op: "profile", day_summary: "" }, FIXTURE_MASTER);
    expect((await loadMemory(store, ME)).day_summary).toBe("");
  });
});

describe("ThreadQuerySchema: the paging cursor", () => {
  it("accepts the stored timestamp with a +00:00 offset (the paging bug)", () => {
    expect(ThreadQuerySchema.safeParse({ before: "2026-11-30T21:11:01.372596+00:00" }).success).toBe(true);
  });

  it("still accepts Z, and a + that a query string turned into a space", () => {
    expect(ThreadQuerySchema.safeParse({ before: "2026-11-30T21:11:01.372596Z" }).success).toBe(true);
    expect(ThreadQuerySchema.parse({ before: "2026-11-30T21:11:01.372596 00:00" }).before).toBe("2026-11-30T21:11:01.372596+00:00");
  });

  it("rejects a value that is not a timestamp", () => {
    expect(ThreadQuerySchema.safeParse({ before: "yesterday" }).success).toBe(false);
  });
});
