/**
 * Classifies a failed call to the AI provider when the cause is billing or quota: the account is out of credits, so the
 * provider refuses every request until it is topped up. Pure (no server or network imports), so the client and the
 * tests can use it. The app's own usage limits (AiBudgetError) are not provider errors: callers check for them first.
 */

/** Shown when the provider has no credits left. The resume and About Me still work, so the message says so. */
export const AI_CREDITS_MESSAGE =
  "The AI service has hit its usage limit or run out of credits, so the tutor can't reply right now. Your resume and About Me still work — try again in a little while.";

/** A billing or quota refusal in the provider's wording: Gemini's RESOURCE_EXHAUSTED, or "credits depleted" style text. */
const CREDIT_TEXT = /RESOURCE_EXHAUSTED|prepayment credits are depleted|credits? (?:are|is) (?:depleted|exhausted)|out of credits|insufficient (?:credits?|balance|quota)|quota/i;

const MAX_DEPTH = 3;

const numberOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The text a provider error carries: its message, its response body (string or JSON object) and its nested error text. */
function textOf(o: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of ["message", "status", "responseBody", "body", "data"]) {
    const v = o[key];
    if (typeof v === "string") parts.push(v);
    else if (v && typeof v === "object") {
      try {
        parts.push(JSON.stringify(v));
      } catch {
        // A circular or unserializable body: its message is enough.
      }
    }
  }
  return parts.join(" ");
}

/**
 * True when the error says the provider is out of credits or over quota: HTTP 402 (payment required), HTTP 429 (the
 * provider's quota answer), RESOURCE_EXHAUSTED, or a "credits are depleted" message. Looks through `cause` too.
 * Accepts AI SDK errors (statusCode, responseBody), Gemini-style status fields, and plain Errors with the text.
 */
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
