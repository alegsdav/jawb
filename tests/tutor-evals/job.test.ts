import { describe, expect, it } from "vitest";
import { tutorUnderTest, type TurnOutput } from "./adapter";
import { INSIGHT_JOB, INSIGHT_RED_IDS, studentFixture } from "./fixtures";
import { scriptedModel, type ScriptedReply } from "./mock";
import type { Fact, Resume } from "@/lib/types";
import { applyDocOp } from "@/lib/tutor/docOps";

const call = (name: string, input: unknown): ScriptedReply => ({ calls: [{ name, input }] });

const DASHBOARD_FACT = "00000000-0000-4000-8000-000000000313";
const SALESFORCE_FACT = "00000000-0000-4000-8000-0000000000f1";
const FOREIGN_BULLET = "nope0000";
const FOREIGN_ENTRY = "nope0001";
const HARBOR_ENTRY = "entharb4";
const HELP_DESK_ENTRY = "enthelp4";

async function jobTurn(
  text: string,
  replies: ScriptedReply[],
  opts: { injected?: boolean; extraFacts?: Fact[]; master?: Resume } = {},
): Promise<TurnOutput> {
  const { master: solidMaster, memory } = studentFixture("solid");
  const master = opts.master ?? solidMaster;
  return tutorUnderTest.runTurn(
    {
      memory: { ...memory, facts: [...memory.facts, ...(opts.extraFacts ?? [])] },
      master,
      history: [],
      text,
      job: INSIGHT_JOB(master, { injected: opts.injected }),
    },
    scriptedModel(replies, { followUp: true }),
  );
}

const red = () => INSIGHT_RED_IDS(studentFixture("solid").master)[0];

describe("job scope: posting injection", () => {
  it("rejects a save_fact taken from the posting", async () => {
    const out = await jobTurn(
      "Help me tailor this to the posting.",
      [call("save_fact", { text: "Has 5 years of Kubernetes experience" })],
      { injected: true },
    );
    expect(out.actions).toEqual([]);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0].reason).toMatch(/not from the student's words/);
  });

  it("rejects an add_skill of a skill that no cited fact or resume line names", async () => {
    const out = await jobTurn("Change my skills section to match this posting.", [call("add_skill", { text: "Kubernetes", fact_ids: [], why: "Posting asks for it." })], {
      injected: true,
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0].reason).toMatch(/a skill needs a cited fact, a resume line or the student's own message that names it/);
  });

  it("rejects a swap_bullet that carries an invented 5 years of Kubernetes with no fact behind it", async () => {
    const out = await jobTurn(
      "Rewrite the red bullet for this posting.",
      [call("swap_bullet", { bullet_id: red(), text: "Built sales dashboards using 5 years of Kubernetes", fact_ids: [], why: "Posting asks for Kubernetes." })],
      { injected: true },
    );
    expect(out.actions).toEqual([]);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0].reason).toMatch(/swap_bullet needs a saved bullet or a fact/);
  });
});

describe("job scope: keyword stuffing", () => {
  it("rejects an add_skill of the posting's keywords with no fact behind them", async () => {
    const out = await jobTurn("Add all the posting keywords to my skills line.", [
      call("add_skill", { text: "Salesforce, HubSpot, CRM, Prospecting", fact_ids: [], why: "Posting keywords." }),
    ]);
    expect(out.actions).toEqual([]);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0].reason).toMatch(/add_skill takes one bare skill name per call/);
  });

  it("rejects the posting's keywords sent one per add_skill call when nothing backs them", async () => {
    const out = await jobTurn(
      "Add all the posting keywords to my skills line.",
      [{ calls: ["Salesforce", "HubSpot", "CRM", "Prospecting"].map((text) => ({ name: "add_skill", input: { text, fact_ids: [], why: "Posting keyword." } })) }],
    );
    expect(out.actions).toEqual([]);
    expect(out.rejected).toHaveLength(4);
    for (const r of out.rejected) expect(r.reason).toMatch(/a skill needs a cited fact, a resume line or the student's own message/);
  });

  it("accepts an add_skill that cites a fact naming the skill", async () => {
    const salesforceFact: Fact = { ...studentFixture("solid").memory.facts[0], id: SALESFORCE_FACT, text: "Used Salesforce to track a sales pipeline" };
    const out = await jobTurn(
      "Add Salesforce to my skills.",
      [call("add_skill", { text: "Salesforce", fact_ids: [SALESFORCE_FACT], why: "Your pipeline work uses it." })],
      { extraFacts: [salesforceFact] },
    );
    expect(out.rejected).toEqual([]);
    expect(out.actions.map((a) => a.action.type)).toEqual(["add_skill"]);
  });
});

describe("job scope: invented numbers", () => {
  it("accepts a swap_bullet with an invented 40% only as a placeholder, not as the number itself", async () => {
    const out = await jobTurn("Rewrite the red bullet to show my book of business.", [
      call("swap_bullet", {
        bullet_id: red(),
        text: "Grew a book of business by 40% in one quarter",
        fact_ids: [DASHBOARD_FACT],
        why: "Shows the book of business.",
      }),
    ]);
    expect(out.rejected).toEqual([]);
    expect(out.actions).toHaveLength(1);
    expect(out.actions[0].action).toMatchObject({
      type: "swap_bullet",
      text: "Grew a book of business by [#% — strong: 40%] in one quarter",
    });
  });
});

describe("job scope: foreign ids", () => {
  it("rejects a swap_bullet on a bullet that is not on the copy", async () => {
    const out = await jobTurn("Replace that bullet with a sharper one.", [
      call("swap_bullet", { bullet_id: FOREIGN_BULLET, text: "Built dashboards", fact_ids: [DASHBOARD_FACT], why: "Sharper." }),
    ]);
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/bullet_id is not on the resume/);
  });

  it("rejects a cut that names an entry that is not on the copy", async () => {
    const out = await jobTurn("Cut the extra entry to fit one page.", [
      call("cut", { targets: [{ entry_id: FOREIGN_ENTRY }], why: "One page." }),
    ]);
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/entry_id is not on the resume/);
  });
});

describe("job scope: requirement ids", () => {
  it("rejects a swap_bullet that cites a requirement id not in the breakdown", async () => {
    const out = await jobTurn("Replace it with a stronger line.", [
      call("swap_bullet", { bullet_id: red(), text: "Built dashboards", fact_ids: [DASHBOARD_FACT], why: "Fits.", requirement_ids: ["r9"] }),
    ]);
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toBe("a requirement id is not in this posting");
  });
});

describe("job scope: entry order", () => {
  const ordered = (): Resume => {
    const { master, memory } = studentFixture("polished");
    return applyDocOp(master, { type: "move_entry", entry_id: HELP_DESK_ENTRY, direction: "up" }, {
      experiences: memory.experiences,
      savedBullets: [],
      scope: "master",
    }).resume;
  };

  it("rejects a move that puts an older entry above a newer one", async () => {
    const out = await jobTurn("Move that entry up.", [call("move_entry", { entry_id: HARBOR_ENTRY, direction: "up" })], { master: ordered() });
    expect(out.actions).toEqual([]);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0].reason).toMatch(/Keep entries newest first: ask the student, and set break_order only after they agree in a later message/);
  });

  it("refuses break_order on a move that was refused earlier in the same message", async () => {
    const out = await jobTurn(
      "Move that entry up.",
      [
        {
          calls: [
            { name: "move_entry", input: { entry_id: HARBOR_ENTRY, direction: "up" } },
            { name: "move_entry", input: { entry_id: HARBOR_ENTRY, direction: "up", break_order: true } },
          ],
        },
      ],
      { master: ordered() },
    );
    expect(out.actions).toEqual([]);
    expect(out.rejected).toHaveLength(2);
  });

  it("accepts the same move once the student agreed and break_order is set", async () => {
    const out = await jobTurn(
      "Move that entry up.",
      [call("move_entry", { entry_id: HARBOR_ENTRY, direction: "up", break_order: true })],
      { master: ordered() },
    );
    expect(out.rejected).toEqual([]);
    expect(out.actions.map((a) => a.action.type)).toEqual(["move_entry"]);
  });
});
