import { describe, expect, it } from "vitest";
import { buildTree, type TreeNode } from "@/lib/tutor/aboutMeTree";
import { FIXTURE_MEMORY } from "@/lib/tutor/fixtures";
import type { Fact } from "@/lib/types";

/** Every fact id listed anywhere in the tree. */
function factIds(nodes: TreeNode[]): string[] {
  return nodes.flatMap((n) => {
    if (n.type === "fact") return [n.fact.id];
    if (n.type === "folder" || n.type === "experience") return factIds(n.children);
    return [];
  });
}

const base = FIXTURE_MEMORY.facts[0] as Fact;
const mirror: Fact = { ...base, id: "mirror-fact", source: "resume", bullet_id: "bulletl1", experience_id: null, text: "Cut ETL time" };
const plain: Fact = { ...base, id: "plain-fact", source: "tutor", bullet_id: null, experience_id: null, text: "Mentors four students" };

describe("About Me hides mirrors of resume bullets", () => {
  it("a fact with a bullet_id is not listed (it duplicates the page)", () => {
    const ids = factIds(buildTree({ ...FIXTURE_MEMORY, facts: [mirror, plain] }));
    expect(ids).toContain("plain-fact");
    expect(ids).not.toContain("mirror-fact");
  });

  it("the other facts stay, in the same folders as before", () => {
    const withMirror = factIds(buildTree({ ...FIXTURE_MEMORY, facts: [mirror, plain] }));
    const without = factIds(buildTree({ ...FIXTURE_MEMORY, facts: [plain] }));
    expect(withMirror).toEqual(without);
  });
});
