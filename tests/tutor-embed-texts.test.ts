import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EmbeddingModel } from "ai";

const h = vi.hoisted(() => ({
  calls: [] as Record<string, unknown>[],
  embeddings: [] as number[][],
}));

vi.mock("ai", () => ({
  embed: async () => {
    throw new Error("embed is not used by embedTexts");
  },
  embedMany: async (args: Record<string, unknown>) => {
    h.calls.push(args);
    return { embeddings: h.embeddings };
  },
}));
vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: () => ({ embeddingModel: () => ({}) }),
}));

import { EMBEDDING_DIMENSIONS, embedTexts } from "@/lib/tutor/embed";

const model = { modelId: "test" } as unknown as EmbeddingModel;
const vector = (fill: number) => Array.from({ length: EMBEDDING_DIMENSIONS }, () => fill);

beforeEach(() => {
  h.calls = [];
  h.embeddings = [];
});

describe("embedTexts", () => {
  it("returns an empty list without calling the model when there is nothing to embed", async () => {
    expect(await embedTexts([], model)).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it("embeds every text in one call with the same dimensions as embedText", async () => {
    h.embeddings = [vector(0.1), vector(0.2)];
    const out = await embedTexts(["first requirement", "second requirement"], model);
    expect(out).toEqual(h.embeddings);
    expect(h.calls).toEqual([
      expect.objectContaining({
        model,
        values: ["first requirement", "second requirement"],
        providerOptions: { google: { outputDimensionality: EMBEDDING_DIMENSIONS } },
      }),
    ]);
  });

  it("throws when a vector has the wrong number of dimensions", async () => {
    h.embeddings = [vector(0.1), [0.1, 0.2]];
    await expect(embedTexts(["a", "b"], model)).rejects.toThrow(`Embedding has 2 dimensions, expected ${EMBEDDING_DIMENSIONS}.`);
  });

  it("throws when the model returns a different number of vectors than texts", async () => {
    h.embeddings = [vector(0.1)];
    await expect(embedTexts(["a", "b"], model)).rejects.toThrow();
  });
});
