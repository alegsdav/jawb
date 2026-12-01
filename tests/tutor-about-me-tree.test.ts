import { describe, expect, it } from "vitest";
import type { Fact } from "@/lib/types";
import { buildTree, type ExperienceNode, type FolderNode, type TreeNode } from "@/lib/tutor/aboutMeTree";
import { FIXTURE_MEMORY } from "@/lib/tutor/fixtures";
import type { Experience, Memory } from "@/lib/tutor/types";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

const exp = (over: Partial<Experience> & Pick<Experience, "id" | "kind" | "title">): Experience => ({
  org: null,
  dates: null,
  location: null,
  entry_id: null,
  created_at: "2026-11-01T00:00:00.000Z",
  updated_at: "2026-11-01T00:00:00.000Z",
  ...over,
});

const fact = (id: string, over: Partial<Fact> = {}): Fact => ({
  id,
  text: `fact ${id}`,
  source: "manual",
  active: true,
  resume_id: null,
  bullet_id: null,
  entry_id: null,
  experience_id: null,
  message_id: null,
  created_at: "2026-11-01T00:00:00.000Z",
  updated_at: "2026-11-01T00:00:00.000Z",
  ...over,
});

const memory = (over: Partial<Memory> = {}): Memory => ({
  ...FIXTURE_MEMORY,
  experiences: [],
  facts: [],
  saved_bullets: [],
  ...over,
});

/** The folder with this id among the top-level nodes (or a sub-folder, by searching children). */
function find(nodes: TreeNode[], id: string): FolderNode | undefined {
  for (const n of nodes) {
    if (n.type === "folder") {
      if (n.id === id) return n;
      const inner = find(n.children, id);
      if (inner) return inner;
    }
  }
  return undefined;
}

const folderIds = (nodes: TreeNode[]) => nodes.flatMap((n) => (n.type === "folder" ? [n.id] : []));
const experienceNodes = (folder: FolderNode | undefined) =>
  (folder?.children ?? []).filter((c): c is ExperienceNode => c.type === "experience");

describe("buildTree: grouping", () => {
  it("puts the top-level folders in display order", () => {
    const tree = buildTree(
      memory({
        experiences: [
          exp({ id: "e1", kind: "work", title: "Intern" }),
          exp({ id: "e2", kind: "other", title: "Tutor" }),
        ],
      }),
      NOW,
    );
    // Leadership and Education are empty here, so they are hidden; Projects and Work always show.
    expect(folderIds(tree)).toEqual(["summary", "focus", "goals", "project", "work", "other", "skills", "avoid"]);
    const all = buildTree(
      memory({
        experiences: [
          exp({ id: "l", kind: "leadership", title: "Lead" }),
          exp({ id: "ed", kind: "education", title: "B.S." }),
        ],
      }),
      NOW,
    );
    expect(folderIds(all)).toEqual(["summary", "focus", "goals", "project", "work", "leadership", "education", "skills", "avoid"]);
  });

  it("files each experience under the folder for its kind", () => {
    const tree = buildTree(
      memory({
        experiences: [
          exp({ id: "w", kind: "work", title: "Intern", entry_id: "entA" }),
          exp({ id: "p", kind: "project", title: "Planner", entry_id: "entB" }),
          exp({ id: "l", kind: "leadership", title: "Lead", org: "Club", entry_id: "entC" }),
        ],
      }),
      NOW,
    );
    expect(experienceNodes(find(tree, "work")).map((e) => e.experience.id)).toEqual(["w"]);
    expect(experienceNodes(find(tree, "project")).map((e) => e.experience.id)).toEqual(["p"]);
    expect(experienceNodes(find(tree, "leadership")).map((e) => e.experience.id)).toEqual(["l"]);
    expect(experienceNodes(find(tree, "leadership"))[0].label).toBe("Lead — Club");
  });

  it("puts a fact under the experience it names, and saved bullets under their experience", () => {
    const tree = buildTree(
      memory({
        experiences: [exp({ id: "w", kind: "work", title: "Intern", entry_id: "entA" })],
        facts: [fact("f1", { experience_id: "w" })],
        saved_bullets: [{ id: "b1", experience_id: "w", text: "Saved line", created_at: "2026-11-02T00:00:00.000Z" }],
      }),
      NOW,
    );
    const [w] = experienceNodes(find(tree, "work"));
    expect(w.children.map((c) => c.type)).toEqual(["fact", "bullet"]);
    expect(w.count).toBe(2);
  });

  it("builds the summary, goals, skills and avoid folders from the profile", () => {
    const tree = buildTree(
      memory({
        profile: { ...FIXTURE_MEMORY.profile, summary: "Hi", goals: ["G1", "G2"], skills: ["S1"], avoid: [] },
      }),
      NOW,
    );
    const summary = find(tree, "summary");
    expect(summary?.children).toEqual([{ type: "summary", key: "summary", text: "Hi" }]);
    expect(summary?.count).toBe(1);
    expect(find(tree, "goals")?.children.map((c) => (c.type === "list-item" ? c.text : ""))).toEqual(["G1", "G2"]);
    expect(find(tree, "goals")?.count).toBe(2);
    expect(find(tree, "skills")?.count).toBe(1);
    expect(find(tree, "avoid")?.label).toBe("Don't bring up");
    expect(find(tree, "avoid")?.count).toBe(0);
  });
});

describe("buildTree: badges", () => {
  it("marks experiences with an entry_id as on the resume and the others as not", () => {
    const tree = buildTree(
      memory({
        experiences: [
          exp({ id: "on", kind: "work", title: "On", entry_id: "entX" }),
          exp({ id: "off", kind: "work", title: "Off", entry_id: null }),
        ],
      }),
      NOW,
    );
    const byId = Object.fromEntries(experienceNodes(find(tree, "work")).map((e) => [e.experience.id, e.onResume]));
    expect(byId).toEqual({ on: true, off: false });
  });

  it("treats a missing entry_id at runtime as not on the resume", () => {
    const raw = exp({ id: "u", kind: "work", title: "Undefined entry" });
    delete (raw as Partial<Experience>).entry_id;
    const [node] = experienceNodes(find(buildTree(memory({ experiences: [raw] }), NOW), "work"));
    expect(node.onResume).toBe(false);
  });
});

describe("buildTree: isNew window", () => {
  const recent = (offsetMs: number, source: Fact["source"] = "tutor") =>
    fact(`f${offsetMs}`, { source, created_at: iso(NOW.getTime() - offsetMs) });

  it("marks a tutor fact saved within the last 24 hours as new", () => {
    const tree = buildTree(memory({ facts: [recent(23 * HOUR)] }), NOW);
    const [loose] = find(tree, "unsorted")?.children ?? [];
    expect(loose).toMatchObject({ type: "fact", isNew: true });
  });

  it("does not mark a tutor fact older than 24 hours", () => {
    const tree = buildTree(memory({ facts: [recent(25 * HOUR)] }), NOW);
    const [loose] = find(tree, "unsorted")?.children ?? [];
    expect(loose).toMatchObject({ type: "fact", isNew: false });
  });

  it("never marks a fact from another source as new, however recent", () => {
    const tree = buildTree(memory({ facts: [recent(60_000, "manual")] }), NOW);
    const [loose] = find(tree, "unsorted")?.children ?? [];
    expect(loose).toMatchObject({ type: "fact", isNew: false });
  });

  it("allows a few minutes of clock skew but not a fact dated far in the future", () => {
    const ahead = (minutes: number) => fact("x", { source: "tutor", created_at: iso(NOW.getTime() + minutes * 60_000) });
    expect(find(buildTree(memory({ facts: [ahead(2)] }), NOW), "unsorted")?.children[0]).toMatchObject({ isNew: true });
    expect(find(buildTree(memory({ facts: [ahead(60)] }), NOW), "unsorted")?.children[0]).toMatchObject({ isNew: false });
  });
});

describe("buildTree: ordering", () => {
  it("lists on-resume experiences before off-resume ones, then most recently updated first", () => {
    const tree = buildTree(
      memory({
        experiences: [
          exp({ id: "offNew", kind: "work", title: "A", entry_id: null, updated_at: "2026-11-20T00:00:00.000Z" }),
          exp({ id: "onOld", kind: "work", title: "B", entry_id: "e1", updated_at: "2026-10-01T00:00:00.000Z" }),
          exp({ id: "onNew", kind: "work", title: "C", entry_id: "e2", updated_at: "2026-11-25T00:00:00.000Z" }),
          exp({ id: "offOld", kind: "work", title: "D", entry_id: null, updated_at: "2026-09-01T00:00:00.000Z" }),
        ],
      }),
      NOW,
    );
    expect(experienceNodes(find(tree, "work")).map((e) => e.experience.id)).toEqual(["onNew", "onOld", "offNew", "offOld"]);
  });

  it("lists facts and saved bullets oldest first, facts before bullets", () => {
    const tree = buildTree(
      memory({
        experiences: [exp({ id: "w", kind: "work", title: "Intern", entry_id: "e" })],
        facts: [
          fact("late", { experience_id: "w", created_at: "2026-11-03T00:00:00.000Z" }),
          fact("early", { experience_id: "w", created_at: "2026-11-01T00:00:00.000Z" }),
        ],
        saved_bullets: [{ id: "b", experience_id: "w", text: "Bullet", created_at: "2026-10-01T00:00:00.000Z" }],
      }),
      NOW,
    );
    const [w] = experienceNodes(find(tree, "work"));
    expect(w.children.map((c) => (c.type === "fact" ? c.fact.id : c.type === "bullet" ? c.bullet.id : c.type))).toEqual([
      "early",
      "late",
      "b",
    ]);
  });

  it("keeps the order of goals, skills and avoid items as stored", () => {
    const tree = buildTree(
      memory({ profile: { ...FIXTURE_MEMORY.profile, goals: ["z", "a", "m"] } }),
      NOW,
    );
    expect(find(tree, "goals")?.children.map((c) => (c.type === "list-item" ? c.key : ""))).toEqual([
      "goals:0",
      "goals:1",
      "goals:2",
    ]);
  });
});

describe("buildTree: hidden empty folders", () => {
  it("hides empty kind folders except Projects and Work", () => {
    const tree = buildTree(memory({ experiences: [] }), NOW);
    expect(folderIds(tree)).toEqual(["summary", "focus", "goals", "project", "work", "skills", "avoid"]);
    expect(find(tree, "project")?.count).toBe(0);
    expect(find(tree, "work")?.count).toBe(0);
  });

  it("shows Leadership, Education and Other only when they have something in them", () => {
    const tree = buildTree(
      memory({ experiences: [exp({ id: "ed", kind: "education", title: "B.S." })] }),
      NOW,
    );
    expect(folderIds(tree)).toContain("education");
    expect(folderIds(tree)).not.toContain("leadership");
    expect(folderIds(tree)).not.toContain("other");
  });

  it("hides Other when it has no experiences and no loose facts", () => {
    const tree = buildTree(memory({ facts: [fact("f", { experience_id: null })] }), NOW);
    expect(folderIds(tree)).toContain("other");
    expect(folderIds(buildTree(memory({ facts: [] }), NOW))).not.toContain("other");
  });
});

describe("buildTree: unsorted facts", () => {
  it("puts facts with no experience in an Unsorted folder inside Other", () => {
    const tree = buildTree(
      memory({
        experiences: [exp({ id: "o", kind: "other", title: "Volunteer" })],
        facts: [fact("loose", { experience_id: null })],
      }),
      NOW,
    );
    const other = find(tree, "other");
    const unsorted = find(tree, "unsorted");
    expect(other?.children.map((c) => (c.type === "folder" ? c.id : c.type))).toEqual(["experience", "unsorted"]);
    expect(unsorted?.children.map((c) => (c.type === "fact" ? c.fact.id : c.type))).toEqual(["loose"]);
    expect(unsorted?.count).toBe(1);
  });

  it("treats a fact pointing at an experience that no longer exists as unsorted", () => {
    const tree = buildTree(
      memory({ experiences: [], facts: [fact("orphan", { experience_id: "gone" })] }),
      NOW,
    );
    expect(find(tree, "unsorted")?.children.map((c) => (c.type === "fact" ? c.fact.id : ""))).toEqual(["orphan"]);
  });

  it("leaves out an Unsorted folder when every fact belongs to an experience", () => {
    const tree = buildTree(
      memory({
        experiences: [exp({ id: "o", kind: "other", title: "Volunteer" })],
        facts: [fact("a", { experience_id: "o" })],
      }),
      NOW,
    );
    expect(find(tree, "unsorted")).toBeUndefined();
  });
});

describe("buildTree: undefined experience_id and entry_id at runtime", () => {
  it("treats undefined experience_id on a fact as null (unsorted, not dropped)", () => {
    const raw = fact("undef");
    delete (raw as Partial<Fact>).experience_id;
    delete (raw as Partial<Fact>).message_id;
    const tree = buildTree(memory({ facts: [raw] }), NOW);
    const unsorted = find(tree, "unsorted");
    expect(unsorted?.children).toHaveLength(1);
    expect(unsorted?.children[0]).toMatchObject({ type: "fact", fact: { id: "undef" } });
  });

  it("does not match an experience when experience_id is undefined and the experience id is 'undefined'", () => {
    const raw = fact("undef");
    delete (raw as Partial<Fact>).experience_id;
    const tree = buildTree(
      memory({ experiences: [exp({ id: "undefined", kind: "work", title: "Trap" })], facts: [raw] }),
      NOW,
    );
    expect(experienceNodes(find(tree, "work"))[0].children).toHaveLength(0);
    expect(find(tree, "unsorted")?.children).toHaveLength(1);
  });
});

describe("buildTree: keys", () => {
  it("gives every node a unique key", () => {
    const keys: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        keys.push(n.key);
        if (n.type === "folder" || n.type === "experience") walk(n.children);
      }
    };
    walk(buildTree(FIXTURE_MEMORY, NOW));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("builds the fixture without throwing and shows the Unsorted folder under Other", () => {
    const tree = buildTree(FIXTURE_MEMORY, NOW);
    expect(find(tree, "unsorted")?.count).toBe(3);
    expect(experienceNodes(find(tree, "other"))).toHaveLength(1);
  });
});
