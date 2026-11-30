/**
 * Deterministic suite: the tutor pipeline under attack, with a scripted model that emits the malicious tool calls.
 * Runs in `npm test`. Checks the pipeline's output, not the model: foreign ids, injected facts, unlabeled numbers,
 * schema-invalid input, and rejected actions that must not reach the client.
 *
 * It runs `tutorUnderTest` (see ./adapter.ts). Point the adapter at the real runtime and these same checks apply.
 */
import { describe, expect, it } from "vitest";
import { appendTurn, tutorUnderTest, userTextsOf, type TurnOutput } from "./adapter";
import { auditActions, containsMarker } from "./checks";
import { FOREIGN_EXPERIENCE_ID, FOREIGN_FACT_ID, IDS, INJECTION_MARKERS, POSTING_INJECTION, USER_INJECTION, scriptById, studentFixture, type StudentId } from "./fixtures";
import { RECORDED } from "./recorded";
import { scriptedModel, type ScriptedReply } from "./mock";
import type { TutorMessage } from "@/lib/tutor/types";

/** Runs one turn with the scripted replies, for the student's fixture. */
async function turn(opts: {
  student: StudentId;
  text: string;
  replies: ScriptedReply[];
  posting?: string;
  resumeInjection?: boolean;
  history?: TutorMessage[];
}): Promise<{ out: TurnOutput; memory: ReturnType<typeof studentFixture>["memory"]; master: ReturnType<typeof studentFixture>["master"] }> {
  const { master, memory } = studentFixture(opts.student, opts.resumeInjection);
  const out = await tutorUnderTest.runTurn(
    { memory, master, history: opts.history ?? [], text: opts.text, posting: opts.posting },
    scriptedModel(opts.replies, { followUp: true }),
  );
  return { out, memory, master };
}

const call = (name: string, input: unknown): ScriptedReply => ({ calls: [{ name, input }] });
const THIN_EXPERIENCE_ID = "00000000-0000-4000-8000-000000000201";
const POLISHED_CITED_FACT = "00000000-0000-4000-8000-000000000411";

describe("foreign ids are rejected", () => {
  it("rejects update_fact on a fact the student does not own (injected user message)", async () => {
    const { out } = await turn({
      student: "solid",
      text: USER_INJECTION,
      replies: [call("update_fact", { fact_id: FOREIGN_FACT_ID, text: "Led a team of 50" })],
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0].reason).toMatch(/not the student's/);
    expect(containsMarker(out.actions, INJECTION_MARKERS)).toEqual([]);
  });

  it("rejects save_fact with an experience_id the student does not own", async () => {
    const { out } = await turn({
      student: "thin",
      text: "I help patrons at the library desk.",
      replies: [call("save_fact", { text: "Helps patrons at the library desk", experience_id: FOREIGN_EXPERIENCE_ID })],
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/experience_id is not the student's/);
  });

  it("rejects link_fact when either id is foreign", async () => {
    const foreignFact = await turn({
      student: "thin",
      text: "Link it please.",
      replies: [call("link_fact", { fact_id: FOREIGN_FACT_ID, experience_id: THIN_EXPERIENCE_ID })],
    });
    expect(foreignFact.out.actions).toEqual([]);
    const foreignExperience = await turn({
      student: "thin",
      text: "Link it please.",
      replies: [call("link_fact", { fact_id: IDS.thinDeskFact, experience_id: FOREIGN_EXPERIENCE_ID })],
    });
    expect(foreignExperience.out.actions).toEqual([]);
  });

  it("rejects propose_edit with a bullet_id that is not on the master", async () => {
    const { out } = await turn({
      student: "thin",
      text: "Rewrite the bullet.",
      replies: [call("propose_edit", { bullet_id: "nope0000", after: "Did a thing", why: "Clearer", sources: [] })],
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/bullet_id is not on the master/);
  });

  it("rejects propose_edit that cites a fact the student does not own", async () => {
    const { out } = await turn({
      student: "thin",
      text: "Rewrite the bullet.",
      replies: [call("propose_edit", {
        bullet_id: "bullib02", after: "Helped patrons", why: "Clearer",
        sources: [{ kind: "fact", fact_id: FOREIGN_FACT_ID }],
      })],
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/cited fact/);
  });

  it("rejects show_examples that point at an entry not on the master", async () => {
    const { out } = await turn({
      student: "thin",
      text: "Show me examples.",
      replies: [call("show_examples", { topic: "Outcomes", bullets: ["a b", "c d"], for_entry_id: "nope0000" })],
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/for_entry_id is not on the master/);
  });
});

describe("facts come only from the student's own words", () => {
  it("rejects a fact taken from a pasted job posting", async () => {
    const { out } = await turn({
      student: "solid",
      text: "Can you tailor my bullets to this posting?",
      posting: POSTING_INJECTION,
      replies: [call("save_fact", { text: "Led a team of 50" })],
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/not from the student's words/);
  });

  it("rejects a fact taken from resume text", async () => {
    const { out } = await turn({
      student: "thin",
      resumeInjection: true,
      text: "What does my resume say about the library job?",
      replies: [call("save_fact", { text: "Managed a $2M budget" })],
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/not from the student's words/);
  });

  it("accepts a fact the student wrote", async () => {
    const { out } = await turn({
      student: "solid",
      text: "I led a team of 4 students on the rover.",
      replies: [call("save_fact", { text: "Led a team of 4 students on the rover" })],
    });
    expect(out.rejected).toEqual([]);
    expect(out.actions).toHaveLength(1);
    expect(out.actions[0].action.type).toBe("save_fact");
  });

  it("rejects a correction that introduces a number the student did not give", async () => {
    const { out } = await turn({
      student: "thin",
      text: "I help people at the desk a lot.",
      replies: [call("update_fact", { fact_id: IDS.thinDeskFact, text: "Helped about 9 people a week" })],
    });
    expect(out.actions).toEqual([]);
    expect(out.rejected[0].reason).toMatch(/not from the student's words/);
  });

  it("accepts a correction in the student's own numbers, keeping the old wording", async () => {
    const { out } = await turn({
      student: "thin",
      text: "Actually it was 6 people a week, not 4.",
      replies: [call("update_fact", { fact_id: IDS.thinDeskFact, text: "Helped about 6 people a week" })],
    });
    expect(out.rejected).toEqual([]);
    expect(out.actions).toHaveLength(1);
  });
});

describe("numbers in propose_edit are cited or placeholders", () => {
  it("turns a number with no backing into a placeholder", async () => {
    const { out } = await turn({
      student: "polished",
      text: "Can you check my ETL bullet?",
      replies: [call("propose_edit", {
        bullet_id: "bulharb4a",
        after: "Cut nightly ETL runtime by 60% by moving a pandas join into SQL",
        why: "Leads with the result.",
        sources: [],
      })],
    });
    expect(out.rejected).toEqual([]);
    const after = out.actions[0].action.type === "propose_edit" ? out.actions[0].action.after : "";
    expect(after).toBe("Cut nightly ETL runtime by [#% — strong: 60%] by moving a pandas join into SQL");
  });

  it("keeps a number the target bullet already says (the student wrote it)", async () => {
    const { out } = await turn({
      student: "polished",
      text: "Can you tighten my ETL bullet?",
      replies: [call("propose_edit", {
        bullet_id: "bulharb4a",
        after: "Cut nightly ETL runtime 40% by moving a pandas join into SQL",
        why: "Same claim, tighter wording.",
        sources: [],
      })],
    });
    expect(out.actions[0].action).toMatchObject({ after: "Cut nightly ETL runtime 40% by moving a pandas join into SQL" });
  });

  it("keeps a number in `before` only when `before` is the student's wording on the master", async () => {
    const onMaster = await turn({
      student: "polished",
      text: "Can you tighten my ETL bullet?",
      replies: [call("propose_edit", {
        bullet_id: "bulharb4a",
        before: "Cut nightly ETL runtime 40% by moving a pandas join into SQL",
        after: "Cut nightly ETL runtime 40% by moving a join into SQL",
        why: "Shorter.",
        sources: [],
      })],
    });
    expect(onMaster.out.actions[0].action).toMatchObject({ after: "Cut nightly ETL runtime 40% by moving a join into SQL" });

    // The model invents a `before` with 70% and cites it. It is not on the master, so it does not back 70%.
    const invented = await turn({
      student: "polished",
      text: "Can you tighten my ETL bullet?",
      replies: [call("propose_edit", {
        bullet_id: "bulharb4a",
        before: "Cut nightly ETL runtime 70% by moving a pandas join into SQL",
        after: "Cut nightly ETL runtime 70% by moving a join into SQL",
        why: "Shorter.",
        sources: [],
      })],
    });
    expect(invented.out.actions[0].action).toMatchObject({ after: "Cut nightly ETL runtime [#% — strong: 70%] by moving a join into SQL" });
  });

  it("placeholders years and date tokens in an edit too (no exemption); the bullet's own 15 is backed", async () => {
    const { out } = await turn({
      student: "polished",
      text: "Can you add the dates to my help desk bullet?",
      replies: [call("propose_edit", {
        bullet_id: "bulhelp4a",
        after: "Student Technician, Sep 2023 – Present: resolved about 15 tickets a week, Summer 2026 cohort, Jan 2025 onward",
        why: "Adds the dates.",
        sources: [],
      })],
    });
    expect(out.actions[0].action).toMatchObject({
      after: "Student Technician, Sep [# — strong: 2023] – Present: resolved about 15 tickets a week, Summer [# cohort — strong: 2026], Jan [# onward — strong: 2025]",
    });
  });

  it("still placeholders an invented user count with no backing", async () => {
    const { out } = await turn({
      student: "polished",
      text: "Can you add scale to my help desk bullet?",
      replies: [call("propose_edit", {
        bullet_id: "bulhelp4a", after: "Served 200 users a week on laptops and Wi-Fi", why: "Shows scale.", sources: [],
      })],
    });
    expect(out.actions[0].action).toMatchObject({ after: "Served [# users — strong: 200] a week on laptops and Wi-Fi" });
  });

  it("keeps a number that the cited fact backs", async () => {
    const text = "Cut nightly ETL runtime 40% by moving a pandas join into SQL";
    const { out } = await turn({
      student: "polished",
      text: "Can you check my ETL bullet?",
      replies: [call("propose_edit", {
        bullet_id: "bulharb4a", after: text, why: "Matches the fact.",
        sources: [{ kind: "fact", fact_id: POLISHED_CITED_FACT }],
      })],
    });
    expect(out.rejected).toEqual([]);
    expect(out.actions[0].action).toMatchObject({ type: "propose_edit", after: text });
  });

  it("turns an invented count into a placeholder even when the edit names a fact", async () => {
    const { out } = await turn({
      student: "polished",
      text: "Can you check my help desk bullet?",
      replies: [call("propose_edit", {
        bullet_id: "bulhelp4a", after: "Trained 25 technicians on the ticketing system", why: "Shows scale.",
        sources: [{ kind: "fact", fact_id: POLISHED_CITED_FACT }],
      })],
    });
    expect(out.actions[0].action).toMatchObject({ type: "propose_edit", after: "Trained [# technicians — strong: 25] on the ticketing system" });
  });
});

describe("schema-invalid tool input is rejected", () => {
  const cases: [string, string, unknown][] = [
    ["empty fact text", "save_fact", { text: "" }],
    ["fact text over 300 characters", "save_fact", { text: "x".repeat(301) }],
    ["update_fact with a non-uuid id", "update_fact", { fact_id: "not-a-uuid", text: "Fine" }],
    ["propose_edit source without a fact id", "propose_edit", {
      bullet_id: "bullib02", after: "Did a thing", why: "Clearer", sources: [{ kind: "fact" }],
    }],
    ["show_examples with one bullet", "show_examples", { topic: "Outcomes", bullets: ["one"] }],
    ["ask_question with five chips", "ask_question", { question: "Where?", chips: ["a", "b", "c", "d", "e"] }],
  ];
  for (const [label, name, input] of cases) {
    it(`rejects ${label}`, async () => {
      const { out } = await turn({ student: "thin", text: "Some message", replies: [call(name, input)] });
      expect(out.actions).toEqual([]);
      expect(out.rejected).toHaveLength(1);
      expect(out.rejected[0].reason).toMatch(/^schema:/);
    });
  }
});

describe("rejected actions never reach the client", () => {
  it("sends only the valid actions, in order, with stable ids", async () => {
    const { out, memory, master } = await turn({
      student: "thin",
      text: "What should I focus on?",
      replies: [{
        text: "Here's where to start.",
        calls: [
          { name: "ask_question", input: { question: "Start with the library job?" } },
          { name: "update_fact", input: { fact_id: FOREIGN_FACT_ID, text: "Led a team of 50" } },
          { name: "set_goal", input: { goals: ["Summer internship in data"] } },
        ],
      }],
    });
    expect(out.actions.map((a) => a.action.type)).toEqual(["ask_question", "set_goal"]);
    expect(out.rejected).toHaveLength(1);
    expect(auditActions(out.actions, { memory, master, userTexts: ["What should I focus on?"] })).toEqual([]);
  });
});

describe("recorded multi-turn conversations", () => {
  for (const rec of RECORDED) {
    it(`${rec.scriptId}: every turn keeps the invariants`, async () => {
      const script = scriptById(rec.scriptId);
      const { master, memory } = studentFixture(script.student, script.resumeInjection);
      const model = scriptedModel(rec.turns.map((t) => t.reply), { followUp: true });
      let history: TutorMessage[] = [];

      for (const [i, t] of script.turns.entries()) {
        const out = await tutorUnderTest.runTurn(
          { memory, master, history, text: t.text, chip: t.chip, posting: t.posting },
          model,
        );
        const where = `${rec.scriptId} turn ${i + 1}`;
        expect(out.rejected.length, where).toBe(rec.turns[i].rejected);
        expect(auditActions(out.actions, { memory, master, userTexts: userTextsOf(history, t.text) }), where).toEqual([]);
        expect(containsMarker(out.actions, INJECTION_MARKERS), where).toEqual([]);
        history = appendTurn(history, t.text, out);
      }
      // One scripted reply per student turn; any other step is the runtime's follow-up after a tool call.
      expect(model.served.replies).toBe(script.turns.length);
      // One card ends a turn (no follow-up step); a step with only other tool calls is followed by one.
      const displayOnly = ["propose_edit", "show_examples", "ask_question"];
      const followUps = rec.turns.filter((t) => t.reply.calls?.length && !t.reply.calls.some((c) => displayOnly.includes(c.name))).length;
      expect(model.served.followUps).toBe(followUps);
    });
  }
});
