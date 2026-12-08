import { geminiJSON, type TokenUsage } from "@/lib/gemini";
import { DEFAULT_MODEL } from "../../scripts/ai-cost";

export type SetupModel = {
  name: string;
  generate(prompt: string): Promise<{ json: unknown; usage: TokenUsage | null }>;
};

export function geminiModel(): SetupModel {
  return {
    name: process.env.GEMINI_MODEL || DEFAULT_MODEL,
    async generate(prompt) {
      const usages: TokenUsage[] = [];
      const json = await geminiJSON<unknown>(prompt, {
        temperature: 0,
        onUsage: (usage) => {
          usages.push(usage);
        },
      });
      return { json, usage: usages.length ? usages[usages.length - 1] : null };
    },
  };
}

export function modelFromEnv(name = process.env.SETUP_EVAL_MODEL || "gemini"): SetupModel {
  if (name === "gemini") return geminiModel();
  throw new Error(`Unknown SETUP_EVAL_MODEL "${name}". The only model for now is "gemini".`);
}
