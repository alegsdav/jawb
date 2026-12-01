import { describe, expect, it } from "vitest";
import { AI_CREDITS_MESSAGE, isProviderOutOfCredits } from "@/lib/aiErrors";
import { friendlyGeminiError, AI_LIMIT_MESSAGE } from "@/lib/gemini";

/** An AI SDK APICallError-like object (statusCode, responseBody, message). */
const apiError = (statusCode: number, responseBody: string, message = "Call failed") => ({
  name: "AI_APICallError",
  message,
  statusCode,
  responseBody,
  isRetryable: false,
});

describe("isProviderOutOfCredits", () => {
  it("is true for HTTP 402 (payment required) and 429 (quota) on an AI SDK error", () => {
    expect(isProviderOutOfCredits(apiError(402, ""))).toBe(true);
    expect(isProviderOutOfCredits(apiError(429, ""))).toBe(true);
  });

  it("is true for RESOURCE_EXHAUSTED in the response body", () => {
    expect(isProviderOutOfCredits(apiError(400, '{"error":{"status":"RESOURCE_EXHAUSTED"}}'))).toBe(true);
  });

  it("is true for a plain Error whose message says the credits are depleted", () => {
    expect(isProviderOutOfCredits(new Error("Your prepayment credits are depleted. Top up to continue."))).toBe(true);
    expect(isProviderOutOfCredits(new Error("Credits are exhausted for this key"))).toBe(true);
  });

  it("is true for a quota message and for a nested cause", () => {
    expect(isProviderOutOfCredits(new Error("You exceeded your current quota"))).toBe(true);
    expect(isProviderOutOfCredits(new Error("wrapped", { cause: apiError(402, "") }))).toBe(true);
  });

  it("is false for ordinary failures (the generic message stays)", () => {
    expect(isProviderOutOfCredits(apiError(500, "internal"))).toBe(false);
    expect(isProviderOutOfCredits(apiError(503, '{"error":{"message":"The model is overloaded."}}'))).toBe(false);
    expect(isProviderOutOfCredits(apiError(400, '{"error":{"message":"API key not valid."}}'))).toBe(false);
    expect(isProviderOutOfCredits(new Error("Network reset"))).toBe(false);
  });

  it("handles missing and non-object values", () => {
    expect(isProviderOutOfCredits(undefined)).toBe(false);
    expect(isProviderOutOfCredits(null)).toBe(false);
    expect(isProviderOutOfCredits("prepayment credits are depleted")).toBe(true);
    expect(isProviderOutOfCredits(42)).toBe(false);
  });
});

describe("friendlyGeminiError uses the out-of-credits wording", () => {
  it("maps 402, 429 and RESOURCE_EXHAUSTED to the credits message", () => {
    expect(friendlyGeminiError(402, "")).toBe(AI_CREDITS_MESSAGE);
    expect(friendlyGeminiError(429, '{"error":{"status":"RESOURCE_EXHAUSTED"}}')).toBe(AI_CREDITS_MESSAGE);
    expect(friendlyGeminiError(400, "prepayment credits are depleted")).toBe(AI_CREDITS_MESSAGE);
  });

  it("keeps the key and outage messages", () => {
    expect(friendlyGeminiError(500, "")).not.toBe(AI_CREDITS_MESSAGE);
    expect(AI_LIMIT_MESSAGE).not.toBe(AI_CREDITS_MESSAGE);
  });
});
