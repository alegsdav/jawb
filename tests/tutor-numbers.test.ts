/**
 * One number rule, three callers: guard.ts (the server's propose_edit guard), docBridge.ts (the document's example and
 * edit path) and tests/tutor-evals/checks.ts (the eval audit). On a shared table of cases they must give the same text.
 */
import { describe, expect, it } from "vitest";
import { paragraph } from "@/lib/doc/model";
import type { DocJSON } from "@/lib/doc/types";
import { withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import type { ProposeEdit } from "@/lib/tutor/actions";
import { guardEditNumbers } from "@/lib/tutor/guard";
import { prepareEdit } from "@/lib/tutor/docBridge";
import { applyNumberGuard, backingKeys, numberKey } from "@/lib/tutor/numbers";
import { placeholderizeNumbers } from "./tutor-evals/checks";

/** A one-entry resume whose only bullet (id b1) says `bulletText`. */
function resumeWith(bulletText: string): Resume {
  const doc: DocJSON = {
    type: "doc",
    content: [
      paragraph("Ada Lovelace", { attrs: { id: "name" } }),
      paragraph("EXPERIENCE", { attrs: { id: "h-exp", borderBottom: true } }),
      paragraph("Analytical Engine\tLondon", { attrs: { id: "e1" } }),
      { type: "bulletList", content: [{ type: "listItem", content: [paragraph(bulletText, { attrs: { id: "b1" } })] }] },
    ],
  };
  return withDoc({ header: { name: "", contact: "" }, sections: [] }, doc);
}

type Row = { after: string; cited?: string[]; current?: string; expected: string };

const ROWS: Row[] = [
  { after: "Served 1,000+ users on launch day", expected: "Served [# users — strong: 1,000+] on launch day" },
  { after: "Cut build time by 40%", cited: ["Cut build time by 40%"], expected: "Cut build time by 40%" },
  { after: "Cut build time by 40%", cited: ["Cut build time by 30%"], expected: "Cut build time by [# — strong: 40%]" },
  { after: "Reached 10K members", cited: ["Reached 10,000 members"], expected: "Reached 10K members" },
  { after: "Grew sign-ups 3x across 5 campuses", expected: "Grew sign-ups [# — strong: 3x] across [# campuses — strong: 5]" },
  { after: "Built EC2 tooling in 2025 for [N users]", expected: "Built EC2 tooling in 2025 for [N users]" },
  { after: "Doubled sign-ups", expected: "[# — strong: Doubled] sign-ups" },
  { after: "Led five teams", cited: ["Led five teams"], expected: "Led five teams" },
  {
    after: "Interned Jan 2025, Sept. 2025, Summer 2026, 2024–2025, 2023 – Present, in 2023",
    expected: "Interned Jan 2025, Sept. 2025, Summer 2026, 2024–2025, 2023 – Present, in 2023",
  },
  { after: "Led the team for 3 years", expected: "Led the team for [# years — strong: 3]" },
  { after: "Led the team for 3 years", cited: ["Led the team for 3 years"], expected: "Led the team for 3 years" },
  { after: "Served 1200 users", expected: "Served [# users — strong: 1200]" },
  {
    after: "Raised coverage from 41% to 78% across billing",
    current: "Wrote tests, raising coverage from 41% to 78%",
    expected: "Raised coverage from 41% to 78% across billing",
  },
  { after: "Served 200 users", current: "Served 40 students", expected: "Served [# users — strong: 200]" },
  { after: "Trained 25 technicians", cited: ["Trained 25 technicians"], expected: "Trained 25 technicians" },
  { after: "Cut costs 40% and saved $500", expected: "Cut costs [# — strong: 40%] and saved [# — strong: $500]" },
  { after: "Shipped the Q3 release, the 3rd milestone", expected: "Shipped the Q3 release, the 3rd milestone" },
  { after: "Ran a 5K in 2019", expected: "Ran a [# — strong: 5K] in 2019" },
];

describe("one number rule: guard.ts, docBridge.ts and the eval checks agree", () => {
  it.each(ROWS.map((r) => [r.after, r] as const))("%s", (_, row) => {
    const cited = row.cited ?? [];
    const current = row.current ?? "Ran a club";

    const fromGuard = guardEditNumbers(row.after, cited, current).text;

    const facts = cited.map((text, i) => ({ id: `f${i}`, text }));
    const edit: ProposeEdit = {
      bullet_id: "b1",
      after: row.after,
      why: "x",
      sources: facts.map((f) => ({ kind: "fact" as const, fact_id: f.id })),
    };
    const prepared = prepareEdit(resumeWith(current), edit, "edit", facts);
    const fromDocBridge = prepared.ok ? prepared.edit.text : `error: ${prepared.error}`;

    const fromChecks = placeholderizeNumbers(row.after, [...cited, current]).text;

    expect(fromGuard).toBe(row.expected);
    expect(fromDocBridge).toBe(row.expected);
    expect(fromChecks).toBe(row.expected);
  });
});

describe("the shared rule's keys", () => {
  it("a quantity has one key: commas, plus signs and magnitude words do not change it", () => {
    expect(numberKey("1,000+")).toBe(numberKey("1000"));
    expect(numberKey("10K")).toBe(numberKey("10,000"));
    expect(numberKey("2.5 million")).toBe(numberKey("2,500,000"));
    expect(numberKey("five")).toBe(numberKey("5"));
  });

  it("a different unit is a different quantity: 40% is not 40 students", () => {
    expect(backingKeys(["Served 40 students"]).has(numberKey("40%"))).toBe(false);
    expect(backingKeys(["Cut costs 40%"]).has(numberKey("40"))).toBe(false);
  });

  it("applyNumberGuard keeps a number whose key the caller has backed", () => {
    expect(applyNumberGuard("Served 40 students", new Set(["40"])).text).toBe("Served 40 students");
    expect(applyNumberGuard("Served 40 students", new Set()).text).toBe("Served [# students — strong: 40]");
  });
});
