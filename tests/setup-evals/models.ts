import { geminiJSON, type TokenUsage } from "@/lib/gemini";
import { DEFAULT_MODEL } from "../../scripts/ai-cost";

export type SetupModel = {
  name: string;
  generate(prompt: string): Promise<{ json: unknown; usage: TokenUsage | null }>;
};

export class GenerateError extends Error {
  usage: TokenUsage | null;

  constructor(message: string, usage: TokenUsage | null) {
    super(message);
    this.name = "GenerateError";
    this.usage = usage;
  }
}

export function geminiModel(): SetupModel {
  return {
    name: process.env.GEMINI_MODEL || DEFAULT_MODEL,
    async generate(prompt) {
      const usages: TokenUsage[] = [];
      const latest = () => (usages.length ? usages[usages.length - 1] : null);
      try {
        const json = await geminiJSON<unknown>(prompt, {
          temperature: 0,
          onUsage: (usage) => {
            usages.push(usage);
          },
        });
        return { json, usage: latest() };
      } catch (e) {
        throw new GenerateError(e instanceof Error ? e.message : String(e), latest());
      }
    },
  };
}

export function modelFromEnv(name = process.env.SETUP_EVAL_MODEL || "gemini"): SetupModel {
  if (name === "gemini") return geminiModel();
  throw new Error(`Unknown SETUP_EVAL_MODEL "${name}". The only model for now is "gemini".`);
}
