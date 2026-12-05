import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { embed, embedMany, type EmbeddingModel } from "ai";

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

export async function embedTexts(texts: string[], model: EmbeddingModel = defaultEmbedder()): Promise<number[][]> {
  if (texts.length === 0) return [];
  const { embeddings } = await embedMany({
    model,
    values: texts,
    providerOptions: { google: { outputDimensionality: EMBEDDING_DIMENSIONS } },
  });
  if (embeddings.length !== texts.length) {
    throw new Error(`Got ${embeddings.length} embeddings for ${texts.length} texts.`);
  }
  for (const embedding of embeddings) {
    if (embedding.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(`Embedding has ${embedding.length} dimensions, expected ${EMBEDDING_DIMENSIONS}.`);
    }
  }
  return embeddings;
}
