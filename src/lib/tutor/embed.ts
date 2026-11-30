/**
 * Text embeddings for the tutor (spec §3, §8): gemini-embedding-001 at 768 dimensions, the size of the halfvec(768)
 * columns. v1 uses them for fact de-duplication only. The model is injectable, so tests never reach the network.
 */
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { embed, type EmbeddingModel } from "ai";

export const EMBEDDING_DIMENSIONS = 768;

export function defaultEmbedder(): EmbeddingModel {
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
  return google.embeddingModel("gemini-embedding-001");
}

/** The embedding of `text` (length EMBEDDING_DIMENSIONS). Throws if the provider returns another size. */
export async function embedText(text: string, model: EmbeddingModel = defaultEmbedder()): Promise<number[]> {
  const { embedding } = await embed({
    model,
    value: text,
    providerOptions: { google: { outputDimensionality: EMBEDDING_DIMENSIONS } },
  });
  if (embedding.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(`Embedding has ${embedding.length} dimensions, expected ${EMBEDDING_DIMENSIONS}.`);
  }
  return embedding;
}
