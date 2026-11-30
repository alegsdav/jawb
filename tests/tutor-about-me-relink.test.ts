import { describe, expect, it } from "vitest";
import { buildDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import { emptyResume, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import { applyDocOp, libraryPatchOps } from "@/lib/tutor/docOps";
import { backfillExperiences, matchRelinks } from "@/lib/tutor/backfill";
import {
  buildTree, entryIdsOf, isExperienceOnResume, membershipDecision, membershipTargetOf,
  type ExperienceNode, type TreeNode,
} from "@/lib/tutor/aboutMeTree";
import type { Experience, Memory } from "@/lib/tutor/types";

// A master where Ellis Chi's entry was re-created: its paragraph id changed, so the library's entry_id ("entchi-old")
// is no longer on the resume. Its first line still names it ("Ellis Chi, CPA", the org).
const plain = (id: string, text: string): FlatEntry => ({ node: paragraph(text, { attrs: { id } }), listType: null, depth: 0, bullet: false });
const heading = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id, borderBottom: true } }), listType: null, depth: 0, bullet: false,
});
const bullet = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: "bulletList", depth: 1, bullet: true,
});

const ELLIS_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VSEE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = new Date("2026-11-30T12:00:00.000Z");

const ELLIS_BULLETS = [
  "Trimmed clinical record processing time by 93%",
  "Automated audit reports for the finance team",
  "Built a reconciliation check across two ledgers",
  "Documented the month-end close runbook",
];

/** VSee was moved above Ellis Chi: the Ellis entry is now the second entry of the section. */
const MASTER: Resume = withDoc(
  emptyResume(),
  buildDoc([
    plain("hdrname", "Ada Chen"),
    heading("secexper", "EXPERIENCE"),
    plain("entvsee", "VSee\tRemote"),
    plain("rolevsee", "Intern\tSummer 2022"),
    bullet("bvsee1", "Shipped video calls"),
    plain("entchi", "Ellis Chi, CPA\tJune 2026 - Present"),
    plain("rolechi", "AI Operations Intern\tSaratoga, CA"),
    ...ELLIS_BULLETS.map((t, i) => bullet(`bchi${i + 1}`, t)),
  ]),
) as Resume;

const exp = (over: Partial<Experience> & Pick<Experience, "id" | "kind" | "title">): Experience => ({
  org: null, dates: null, location: null, entry_id: null,
  created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
  ...over,
});

const ELLIS = exp({ id: ELLIS_ID, kind: "work", title: "AI Operations Intern", org: "Ellis Chi, CPA", entry_id: "entchi-old" });
const VSEE = exp({ id: VSEE_ID, kind: "work", title: "Intern", org: "VSee", entry_id: "entvsee" });

const memory = (experiences: Experience[] = [ELLIS, VSEE]): Memory => ({
  profile: {
    summary: "", goals: [], avoid: [], skills: [], settings: {},
    priorities: { strengths: [], gaps: [], weakest_bullet_ids: [] }, data_consent: false, onboarded_at: null,
  },
  experiences,
  facts: [],
  saved_bullets: [],
});

/** Every node of a tree, depth first. */
function walk(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => [n, ...("children" in n ? walk(n.children) : [])]);
}
const experienceNodeOf = (tree: TreeNode[], id: string): ExperienceNode => {
  const found = walk(tree).find((n): n is ExperienceNode => n.type === "experience" && n.experience.id === id);
  if (!found) throw new Error(`no experience node ${id}`);
  return found;
};

describe("a stale entry link heals to the entry it names", () => {
  it("matches the stale experience to its entry by the entry's first line, once", () => {
    expect(matchRelinks(MASTER, [ELLIS, VSEE])).toEqual([{ id: ELLIS_ID, entry_id: "entchi" }]);
  });

  it("does not guess when two entries (or two experiences) could be the one", () => {
    const twin = withDoc(emptyResume(), buildDoc([
      heading("secexper", "EXPERIENCE"),
      plain("entchi", "Ellis Chi, CPA\tJune 2026 - Present"),
      plain("rolechi", "AI Operations Intern\tSaratoga, CA"),
      plain("entchi2", "Ellis Chi, CPA\tJan 2024 - May 2024"),
      plain("rolechi2", "Data Intern\tSaratoga, CA"),
    ])) as Resume;
    expect(matchRelinks(twin, [ELLIS])).toEqual([]);
    const second = exp({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", kind: "work", title: "AI Operations Intern", org: "Ellis Chi, CPA", entry_id: "entgone" });
    expect(matchRelinks(MASTER, [ELLIS, second])).toEqual([]);
  });

  it("leaves an unlinked experience alone (it was taken off the resume on purpose)", () => {
    expect(matchRelinks(MASTER, [{ ...ELLIS, entry_id: null }])).toEqual([]);
  });

  it("attaches the entry's resume lines to the experience, so its bullets show and can be toggled", () => {
    const entryOf = entryIdsOf(MASTER, [ELLIS, VSEE]);
    expect(entryOf.get(ELLIS_ID)).toBe("entchi");
    const tree = buildTree(memory(), NOW, MASTER, { resumeIds: new Set(["entchi", "rolechi", ...ELLIS_BULLETS.map((_, i) => `bchi${i + 1}`)]) });
    const node = experienceNodeOf(tree, ELLIS_ID);
    const lines = node.children.filter((c): c is Extract<TreeNode, { type: "resume-line" }> => c.type === "resume-line");
    expect(lines.map((l) => l.text)).toEqual(["AI Operations Intern\tSaratoga, CA", ...ELLIS_BULLETS]);
    expect(lines.filter((l) => l.isBullet).every((l) => l.experience_id === ELLIS_ID)).toBe(true);
    expect(node.onResume).toBe(true);
  });

  it("shows the experience as on the resume only while its healed entry is on the resume", () => {
    const on = buildTree(memory(), NOW, MASTER, { resumeIds: new Set(["entchi"]) });
    expect(experienceNodeOf(on, ELLIS_ID).onResume).toBe(true);
    const off = buildTree(memory(), NOW, MASTER, { resumeIds: new Set(["entvsee"]) });
    expect(experienceNodeOf(off, ELLIS_ID).onResume).toBe(false);
  });

  it("uses the healed entry for the dot: taking it off removes that entry", () => {
    const tree = buildTree(memory(), NOW, MASTER, { resumeIds: new Set(["entchi"]) });
    const node = experienceNodeOf(tree, ELLIS_ID);
    const target = membershipTargetOf(node, { experiences: [ELLIS, VSEE], master: MASTER, membership: { resumeIds: new Set(["entchi"]) } });
    expect(target).toMatchObject({ kind: "experience", on: true, entry_id: "entchi" });
    expect(membershipDecision(target!)).toEqual({ type: "change", action: { type: "remove_entry", entry_id: "entchi" }, then: null });
  });

  it("removing the healed entry records the experience as off the resume, with its bullets", () => {
    const res = applyDocOp(MASTER, { type: "remove_entry", entry_id: "entchi" }, { experiences: [ELLIS, VSEE], savedBullets: [] });
    expect(res.library).toEqual([
      { op: "experience.offResume", experience_id: ELLIS_ID, bullets: ELLIS_BULLETS, entry_id: "entchi" },
    ]);
    expect(libraryPatchOps(res.library)).toEqual([
      { op: "experience.offResume", id: ELLIS_ID, bullets: ELLIS_BULLETS },
    ]);
  });

  it("the server backfill relinks the experience instead of unlinking it and creating a duplicate", () => {
    const plan = backfillExperiences(MASTER, [ELLIS, VSEE], [], []);
    expect(plan.relink).toEqual([{ id: ELLIS_ID, entry_id: "entchi" }]);
    expect(plan.toUnlink).toEqual([]);
    expect(plan.toCreate).toEqual([]);
  });

  it("does not relink an experience that is on another entry", () => {
    const plan = backfillExperiences(MASTER, [ELLIS, { ...VSEE, entry_id: "entchi" }], [], []);
    expect(plan.relink).toEqual([]);
  });

  it("a just-placed experience is on the resume at once, from the entry the document placed it at", () => {
    const fresh = exp({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", kind: "work", title: "Data Intern" });
    const pendingEntries = new Map([[fresh.id, "entnew"]]);
    expect(isExperienceOnResume(fresh, { resumeIds: new Set(["entnew"]), pendingEntries })).toBe(true);
    // The entry is not on the resume (it was taken off again): the dot is off.
    expect(isExperienceOnResume(fresh, { resumeIds: new Set(["entvsee"]), pendingEntries })).toBe(false);
    // Without a document, the pending entry alone makes it on.
    expect(isExperienceOnResume(fresh, { pendingEntries })).toBe(true);
    expect(isExperienceOnResume(fresh, { pendingOn: new Set([fresh.id]) })).toBe(true);
    expect(isExperienceOnResume(fresh, {})).toBe(false);
  });

  it("a pending experience's dot removes the entry it was placed at", () => {
    const fresh = exp({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", kind: "work", title: "Data Intern" });
    const membership = { resumeIds: new Set(["entnew"]), pendingEntries: new Map([[fresh.id, "entnew"]]) };
    const tree = buildTree(memory([fresh]), NOW, MASTER, membership);
    const target = membershipTargetOf(experienceNodeOf(tree, fresh.id), { experiences: [fresh], master: MASTER, membership });
    expect(membershipDecision(target!)).toEqual({ type: "change", action: { type: "remove_entry", entry_id: "entnew" }, then: null });
  });

  it("an experience with a current link keeps it (no relink, no change)", () => {
    const linked = { ...ELLIS, entry_id: "entchi" };
    expect(entryIdsOf(MASTER, [linked]).get(ELLIS_ID)).toBe("entchi");
    expect(isExperienceOnResume(linked, { resumeIds: new Set(["entchi"]) }, "entchi")).toBe(true);
  });
});
