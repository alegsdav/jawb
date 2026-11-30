/**
 * The number rule (src/lib/tutor/numbers.ts): one rule, three callers: guard.ts (the server's propose_edit guard),
 * docBridge.ts (the document's example and edit path) and tests/tutor-evals/checks.ts (the eval audit). On a shared
 * table of cases they must give the same text.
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
  { after: "Grew to 2000 users", expected: "Grew to [# users — strong: 2000]" },
  { after: "Grew to 2,000 users", cited: ["2000 users"], expected: "Grew to 2,000 users" },
  { after: "Cut build time by 40%", cited: ["Cut build time by 40%"], expected: "Cut build time by 40%" },
  { after: "Cut build time by 40%", cited: ["Cut build time by 30%"], expected: "Cut build time by [#% — strong: 40%]" },
  { after: "Grew sign-ups 3x across 5 campuses", expected: "Grew sign-ups [#x — strong: 3x] across [# campuses — strong: 5]" },
  // Digits inside a word or a tech name are not numbers: they stay as written.
  { after: "Deployed on AWS EC2 and S3", expected: "Deployed on AWS EC2 and S3" },
  { after: "Built on Python3 with ES6 and OAuth2", expected: "Built on Python3 with ES6 and OAuth2" },
  { after: "Ran H100 GPUs for 3D renders and 5G tests", expected: "Ran H100 GPUs for 3D renders and 5G tests" },
  { after: "Won 3rd place", expected: "Won 3rd place" },
  // Magnitude and multiplier suffixes are part of the number.
  { after: "Served 200k users", expected: "Served [# users — strong: 200k]" },
  { after: "Served 200k users", cited: ["200k users"], expected: "Served 200k users" },
  { after: "Made it 10x faster", expected: "Made it [#x — strong: 10x] faster" },
  { after: "Raised $1.2M", expected: "Raised [# — strong: $1.2M]" },
  { after: "Built tooling in 2025 for [N users]", expected: "Built tooling in [# — strong: 2025] for [N users]" },
  { after: "Doubled sign-ups", expected: "Doubled sign-ups" },
  { after: "Led five teams", cited: ["Led five teams"], expected: "Led five teams" },
  { after: "Summer 2025", expected: "Summer [# — strong: 2025]" },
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
  { after: "Cut costs 40% and saved $500", expected: "Cut costs [#% — strong: 40%] and saved [# — strong: $500]" },
  { after: "Served [N] users and 40 clubs", expected: "Served [N] users and [# clubs — strong: 40]" },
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
  it("a number has one key: commas and the sign do not change its value", () => {
    expect(numberKey("1,000+")).toBe(numberKey("1000"));
    expect(numberKey("200k")).toBe(numberKey("200,000"));
    expect(numberKey("200k")).not.toBe(numberKey("200"));
    expect(numberKey("2,000")).toBe(numberKey("2000"));
    expect(numberKey("$10")).toBe(numberKey("10"));
  });

  it("the key is the value: a percent backs the same number of anything", () => {
    expect(backingKeys(["Served 40 students"]).has(numberKey("40%"))).toBe(true);
  });

  it("applyNumberGuard keeps a number whose key the caller has backed", () => {
    expect(applyNumberGuard("Served 40 students", new Set(["40"])).text).toBe("Served 40 students");
    expect(applyNumberGuard("Served 40 students", new Set()).text).toBe("Served [# students — strong: 40]");
  });

  it("a number already inside [brackets] is untouched, and a backing text's brackets back nothing", () => {
    expect(applyNumberGuard("Served [# users — strong: 2000]", new Set()).text).toBe("Served [# users — strong: 2000]");
    expect(backingKeys(["Served [# users — strong: 2000]"]).has("2000")).toBe(false);
  });
});
