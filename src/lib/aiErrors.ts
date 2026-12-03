/**
 * Classifies a failed call to the AI provider when the cause is billing or quota: the account is out of credits, so the
 * provider refuses every request until it is topped up. Pure (no server or network imports), so the client and the
 * tests can use it. The app's own usage limits (AiBudgetError) are not provider errors: callers check for them first.
 */

export const AI_CREDITS_MESSAGE =
  "The AI service has hit its usage limit or run out of credits, so the tutor can't reply right now. Your resume and About Me still work — try again in a little while.";

const CREDIT_TEXT = /RESOURCE_EXHAUSTED|prepayment credits are depleted|credits? (?:are|is) (?:depleted|exhausted)|out of credits|insufficient (?:credits?|balance|quota)|quota/i;

const MAX_DEPTH = 3;

const numberOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function textOf(o: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of ["message", "status", "responseBody", "body", "data"]) {
    const v = o[key];
    if (typeof v === "string") parts.push(v);
    else if (v && typeof v === "object") {
      try {
        parts.push(JSON.stringify(v));
      } catch {
      }
    }
  }
  return parts.join(" ");
}

export function isProviderOutOfCredits(err: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH || err === null || err === undefined) return false;
  if (typeof err === "string") return CREDIT_TEXT.test(err);
  if (typeof err !== "object") return false;
  const o = err as Record<string, unknown>;
  const status = numberOr(o.statusCode) ?? numberOr(o.status);
  if (status === 402 || status === 429) return true;
  if (CREDIT_TEXT.test(textOf(o))) return true;
  return o.cause !== undefined && isProviderOutOfCredits(o.cause, depth + 1);
}
