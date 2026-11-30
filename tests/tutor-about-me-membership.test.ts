import { describe, expect, it } from "vitest";
import { buildDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import { emptyResume, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import {
  buildTree,
  isExperienceOnResume,
  membershipDecision,
  membershipTargetOf,
  sectionIdFor,
  type ExperienceNode,
  type MembershipTarget,
  type TreeNode,
} from "@/lib/tutor/aboutMeTree";
import { StructuralActionSchema } from "@/lib/tutor/actions";
import { MemoryPatchSchema } from "@/lib/tutor/api-contract";
import type { Experience, Memory, SavedBullet } from "@/lib/tutor/types";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const plain = (id: string, text: string): FlatEntry => ({ node: paragraph(text, { attrs: { id } }), listType: null, depth: 0, bullet: false });
const heading = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id, borderBottom: true } }), listType: null, depth: 0, bullet: false,
});
const bullet = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: "bulletList", depth: 1, bullet: true,
});

const BULLET_TEXT = "Built a data-quality checker in Python";
// Experience and saved bullet ids are uuids: the action and patch schemas require it.
const LUMEN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CAMPUS_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SB1_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SB2_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const MASTER: Resume = withDoc(
  emptyResume(),
  buildDoc([
    plain("hdrname1", "Maya Okafor"),
    heading("secexper", "EXPERIENCE"),
    plain("entlumen", "Lumen Analytics\tSeattle, WA"),
    plain("rolelumn", "Software Engineering Intern\tJun 2025 – Aug 2025"),
    bullet("bulletl1", BULLET_TEXT),
    heading("seceduc1", "EDUCATION"),
    plain("entuwedu", "University of Washington\tSeattle, WA"),
    plain("roleuwed", "B.S. Computer Science\tExpected June 2027"),
    heading("secskill", "SKILLS"),
    plain("skilltl1", "Languages & Tools: Python, SQL, React"),
  ]),
) as Resume;

const exp = (over: Partial<Experience> & Pick<Experience, "id" | "kind" | "title">): Experience => ({
  org: null, dates: null, location: null, entry_id: null,
  created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  ...over,
});

const LUMEN = exp({ id: LUMEN_ID, kind: "work", title: "Software Engineering Intern", org: "Lumen Analytics", entry_id: "entlumen" });
const CAMPUS = exp({ id: CAMPUS_ID, kind: "work", title: "Campus tutor" });

const saved = (id: string, experience_id: string, text: string): SavedBullet => ({
  id, experience_id, text, created_at: "2026-11-01T00:00:00.000Z",
});

const memory = (over: Partial<Memory> = {}): Memory => ({
  profile: {
    summary: "", goals: [], avoid: [], skills: [], settings: {},
    priorities: { strengths: [], gaps: [], weakest_bullet_ids: [] }, data_consent: false, onboarded_at: null,
  },
  experiences: [LUMEN, CAMPUS],
  facts: [],
  saved_bullets: [saved(SB1_ID, LUMEN_ID, "Cut report time in half"), saved(SB2_ID, CAMPUS_ID, "Ran weekly office hours")],
  ...over,
});

/** Every node of a tree, depth first. */
function walk(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => [n, ...("children" in n ? walk(n.children) : [])]);
}
const find = <T extends TreeNode["type"]>(nodes: TreeNode[], type: T) =>
  walk(nodes).filter((n): n is Extract<TreeNode, { type: T }> => n.type === type);
const experienceNode = (nodes: TreeNode[], id: string): ExperienceNode =>
  find(nodes, "experience").find((n) => n.experience.id === id) as ExperienceNode;

describe("resume lines carry their paragraph ids", () => {
  it("gives every resume line its paragraph id, and the bullet and its entry", () => {
    const tree = buildTree(memory(), NOW, MASTER);
    const lines = find(tree, "resume-line");
    const bulletLine = lines.find((l) => l.lineId === "bulletl1");
    expect(bulletLine).toMatchObject({ isBullet: true, text: BULLET_TEXT, entry_id: "entlumen", experience_id: LUMEN_ID });
    expect(lines.find((l) => l.lineId === "skilltl1")).toMatchObject({ isBullet: false, entry_id: null, experience_id: null });
  });

  it("names the experience of an education entry only when it has one", () => {
    const tree = buildTree(memory(), NOW, MASTER);
    const lines = find(tree, "resume-line");
    // The education entry has no experience in this memory: its line sits under the kind folder, with no experience.
    expect(lines.find((l) => l.lineId === "roleuwed")).toMatchObject({ isBullet: false, experience_id: null, entry_id: "entuwedu" });
  });
});

describe("membership derivation", () => {
  it("without the page, an experience is on the resume when its entry is linked", () => {
    const tree = buildTree(memory(), NOW, MASTER);
    expect(experienceNode(tree, LUMEN_ID).onResume).toBe(true);
    expect(experienceNode(tree, CAMPUS_ID).onResume).toBe(false);
  });

  it("with the page, the document's paragraph ids decide: a linked entry missing from the page is off", () => {
    const tree = buildTree(memory(), NOW, MASTER, { resumeIds: new Set(["hdrname1"]) });
    expect(experienceNode(tree, LUMEN_ID).onResume).toBe(false);
  });

  it("an experience put on the resume and not yet linked shows as on while it is pending", () => {
    const tree = buildTree(memory(), NOW, MASTER, { resumeIds: new Set(["entlumen"]), pendingOn: new Set([CAMPUS_ID]) });
    expect(experienceNode(tree, CAMPUS_ID).onResume).toBe(true);
    expect(isExperienceOnResume(CAMPUS, { pendingOn: new Set([CAMPUS_ID]) })).toBe(true);
    expect(isExperienceOnResume(CAMPUS, {})).toBe(false);
  });

  it("resume lines are on the resume when the page's ids contain them", () => {
    const tree = buildTree(memory(), NOW, MASTER, { resumeIds: new Set(["bulletl1"]) });
    const bulletLine = find(tree, "resume-line").find((l) => l.lineId === "bulletl1");
    const rolePlain = find(tree, "resume-line").find((l) => l.lineId === "rolelumn");
    expect(bulletLine?.onResume).toBe(true);
    expect(rolePlain?.onResume).toBe(false);
  });

  it("sections: the first experience section of a kind, or null", () => {
    expect(sectionIdFor(MASTER, "work")).toBe("secexper");
    expect(sectionIdFor(MASTER, "education")).toBe("seceduc1");
    expect(sectionIdFor(MASTER, "leadership")).toBeNull();
    expect(sectionIdFor(null, "work")).toBeNull();
  });
});

describe("the toggle decision", () => {
  const ctx = (membership = {}) => ({ experiences: memory().experiences, master: MASTER, membership });
  const target = (type: TreeNode["type"], pick: (n: TreeNode) => boolean, membership = {}): MembershipTarget => {
    const node = walk(buildTree(memory(), NOW, MASTER, membership)).find((n) => n.type === type && pick(n));
    if (!node) throw new Error(`no ${type} node`);
    const t = membershipTargetOf(node, ctx(membership));
    if (!t) throw new Error(`no target for ${type}`);
    return t;
  };

  it("an experience on the resume is taken off: remove_entry, the bridge records the library side", () => {
    const d = membershipDecision(target("experience", (n) => n.type === "experience" && n.experience.id === LUMEN_ID));
    expect(d).toEqual({ type: "change", action: { type: "remove_entry", entry_id: "entlumen" }, then: null });
  });

  it("an experience off the resume is put on: add_entry into the section for its kind", () => {
    const d = membershipDecision(target("experience", (n) => n.type === "experience" && n.experience.id === CAMPUS_ID));
    expect(d).toEqual({ type: "change", action: { type: "add_entry", section_id: "secexper", experience_id: CAMPUS_ID }, then: null });
  });

  it("an experience with no section for its kind is disabled, with the reason", () => {
    const d = membershipDecision({ kind: "experience", experience: { ...CAMPUS, kind: "leadership" }, on: false, section_id: null });
    expect(d).toEqual({ type: "disabled", reason: expect.stringContaining("no section") });
  });

  it("an experience still pending has no entry to remove yet, so the click is disabled", () => {
    const d = membershipDecision({ kind: "experience", experience: CAMPUS, on: true, section_id: "secexper" });
    expect(d.type).toBe("disabled");
  });

  it("a resume bullet taken off: remove_bullet, then bullet.offResume keeps its text on the experience", () => {
    const d = membershipDecision(target("resume-line", (n) => n.type === "resume-line" && n.lineId === "bulletl1"));
    expect(d).toEqual({
      type: "change",
      action: { type: "remove_bullet", bullet_id: "bulletl1" },
      then: { op: "bullet.offResume", bullet_id: "bulletl1", experience_id: LUMEN_ID, text: BULLET_TEXT },
    });
  });

  it("a resume bullet whose entry has no experience is disabled", () => {
    const d = membershipDecision({ kind: "resume-bullet", lineId: "bulletl1", text: BULLET_TEXT, experience_id: null, on: true });
    expect(d.type).toBe("disabled");
  });

  it("a saved bullet put on: add_bullet under its entry, then bullet.toResume", () => {
    const bullet = memory().saved_bullets[0];
    const d = membershipDecision(membershipTargetOf({ type: "bullet", key: "b", bullet }, ctx()) as MembershipTarget);
    expect(d).toEqual({
      type: "change",
      action: { type: "add_bullet", entry_id: "entlumen", text: "Cut report time in half" },
      then: { op: "bullet.toResume", saved_bullet_id: SB1_ID, entry_id: "entlumen" },
    });
  });

  it("a saved bullet of an experience that is off the resume is disabled, with the reason", () => {
    const bullet = memory().saved_bullets[1];
    const d = membershipDecision(membershipTargetOf({ type: "bullet", key: "b", bullet }, ctx()) as MembershipTarget);
    expect(d).toEqual({ type: "disabled", reason: "Put its experience on your resume first." });
  });

  it("every decision's action and patch are valid under the real schemas", () => {
    const decisions = [
      membershipDecision(target("experience", (n) => n.type === "experience" && n.experience.id === LUMEN_ID)),
      membershipDecision(target("experience", (n) => n.type === "experience" && n.experience.id === CAMPUS_ID)),
      membershipDecision(target("resume-line", (n) => n.type === "resume-line" && n.lineId === "bulletl1")),
      membershipDecision(membershipTargetOf({ type: "bullet", key: "b", bullet: memory().saved_bullets[0] }, ctx()) as MembershipTarget),
    ];
    for (const d of decisions) {
      if (d.type !== "change") continue;
      expect(StructuralActionSchema.safeParse(d.action).success).toBe(true);
      if (d.then) expect(MemoryPatchSchema.safeParse(d.then).success).toBe(true);
    }
  });
});
