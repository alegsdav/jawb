import type { Fit } from "./types";

export function fitFromScore(score: number): Fit {
  return score >= 75 ? "strong" : score >= 50 ? "possible" : "stretch";
}
