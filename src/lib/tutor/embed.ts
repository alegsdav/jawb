import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { embed, type EmbeddingModel } from "ai";

export const EMBEDDING_DIMENSIONS = 768;

function defaultEmbedder(): EmbeddingModel {
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
  return google.embeddingModel("gemini-embedding-001");
}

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
