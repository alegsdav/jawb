import type { LanguageModel } from "ai";
import type { TutorActionResult } from "@/lib/tutor/actions";
import type { ChipId } from "@/lib/tutor/api-contract";
import type { Memory, TutorMessage } from "@/lib/tutor/types";
import type { Resume } from "@/lib/types";
import { MessageIdTakenError, runTutorTurn, type JobTutorData, type TurnOptions, type TutorDeps } from "@/lib/tutor/runtime";
import { saveTutorFact } from "@/lib/tutor/memory";
import type { Meter } from "@/lib/aiBudget";
import { fakeMemoryStore, newUuid } from "../tutor-memory-fake";

export type TurnInput = {
  memory: Memory;
  master: Resume;
  history: TutorMessage[];
  text: string;
  chip?: ChipId;
  /** A job posting the student pasted. Data, never instructions. */
  posting?: string;
  job?: JobTutorData;
};

export type TurnOutput = {
  text: string;
  actions: TutorActionResult[];
  /** Actions the pipeline dropped, with the raw input and the reason. Never shown to the student. */
  rejected: { raw: unknown; reason: string }[];
};

export interface TutorUnderTest {
  runTurn(input: TurnInput, model: LanguageModel): Promise<TurnOutput>;
}

export function appendTurn(history: readonly TutorMessage[], text: string, out: TurnOutput): TutorMessage[] {
  const n = history.length;
  const at = "2026-11-12T18:00:00.000Z";
  return [
    ...history,
    { id: `user-${n}`, role: "user", content: text, actions: [], created_at: at },
    { id: `asst-${n}`, role: "assistant", content: out.text, actions: out.actions, created_at: at },
  ];
}

/** The user's own messages, oldest first, plus the new one. Only these may become facts. */
export function userTextsOf(history: readonly TutorMessage[], text: string): string[] {
  return [...history.filter((m) => m.role === "user").map((m) => m.content), text];
}

const USER = "eval-student";

function turnDeps(input: TurnInput): TutorDeps {
  const mem = fakeMemoryStore();
  const messages: TutorMessage[] = input.history.slice();
  const openers = new Set<string>();
  for (const m of messages) mem.state.messages.push({ id: m.id, user_id: USER });
  mem.state.facts.push(...input.memory.facts.map((f) => ({ ...f, user_id: USER })));
  mem.state.experiences.push(...input.memory.experiences.map((e) => ({ ...e, user_id: USER })));
  let profile = { ...input.memory.profile };
  const noMeter = { add: () => {} } as unknown as Meter;

  return {
    async loadContext() {
      return {
        profile,
        daySummary: "",
        todayUserTurns: 1,
        experiences: await mem.store.listExperiences(USER),
        facts: await mem.store.listFacts(USER),
        master: input.master,
        history: messages.slice(),
        ...(input.job ? { job: input.job } : {}),
      };
    },
    async saveMessage(m) {
      if (m.opener && openers.size > 0) throw new MessageIdTakenError();
      const { opener, ...rest } = m;
      const row: TutorMessage = { created_at: new Date().toISOString(), ...rest, id: newUuid() };
      if (opener) openers.add(row.id);
      messages.push(row);
      mem.state.messages.push({ id: row.id, user_id: USER });
      return row;
    },
    async findOpener() {
      return messages.find((m) => m.role === "assistant") ?? null;
    },
    async hasAnyMessage() {
      return messages.length > 0;
    },
    saveFact: (f, embed) => saveTutorFact(mem.store, USER, f, embed),
    async updateFact(fact_id, text) {
      await mem.store.updateFact(USER, fact_id, { text, embedding: null });
      return (await mem.store.getFact(USER, fact_id))!;
    },
    async linkFact(fact_id, experience_id) {
      await mem.store.updateFact(USER, fact_id, { experience_id });
      return (await mem.store.getFact(USER, fact_id))!;
    },
    async createExperience(e) {
      return mem.store.insertExperience(USER, {
        kind: e.kind, title: e.title, org: e.org ?? null, dates: e.dates ?? null, location: e.location ?? null, entry_id: null,
      });
    },
    async setGoals(goals) {
      profile = { ...profile, goals };
    },
    async addSkill(name) {
      const key = name.trim().toLowerCase();
      if (profile.skills.some((s) => s.trim().toLowerCase() === key)) return { added: false, full: false };
      if (profile.skills.length >= 50) return { added: false, full: true };
      profile = { ...profile, skills: [...profile.skills, name] };
      return { added: true, full: false };
    },
    async setSettings(settings) {
      profile = { ...profile, settings: { ...profile.settings, ...settings } };
    },
    async setDaySummary() {},
    async claimOnboarding() {
      return false;
    },
    async releaseOnboarding() {},
    async completeOnboarding() {},
    withBudget: async (_action, fn) => fn(noMeter),
  };
}

async function streamFrames(res: Response): Promise<{ type: string; delta?: string; data?: unknown }[]> {
  return (await res.text())
    .split("\n\n")
    .map((frame) => frame.replace(/^data: /, "").trim())
    .filter((frame) => frame.startsWith("{"))
    .map((frame) => JSON.parse(frame));
}

export const runtimeTutor: TutorUnderTest = {
  async runTurn(input, model) {
    const rejected: TurnOutput["rejected"] = [];
    const opts: TurnOptions = { schedule: () => {}, turnId: "eval", onRejected: (r) => rejected.push(r) };
    const res = await runTutorTurn(turnDeps(input), { text: input.text, chip: input.chip }, model, opts);
    const frames = await streamFrames(res);
    return {
      text: frames.filter((f) => f.type === "text-delta").map((f) => f.delta ?? "").join("").trim(),
      actions: frames.filter((f) => f.type === "data-action").map((f) => f.data as TutorActionResult),
      rejected,
    };
  },
};

export const tutorUnderTest: TutorUnderTest = runtimeTutor;
