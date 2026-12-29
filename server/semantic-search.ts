import { resolve } from 'node:path';
import type { FeatureExtractionPipeline } from '@huggingface/transformers';

export type Passage = { key: string; text: string };
export type SemanticSearch = (question: string, passages: Passage[], signal: AbortSignal) => Promise<number[]>;

const cacheSize = 2048;
const batchSize = 8;

export function createSemanticSearch(directory: string): SemanticSearch {
  let pending: Promise<FeatureExtractionPipeline> | undefined;
  const documentVectors = new Map<string, Float32Array>();

  function load() {
    pending ??= import('@huggingface/transformers').then(({ pipeline }) =>
      pipeline('feature-extraction', resolve(directory), {
        dtype: 'q8', local_files_only: true,
        session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
      })).catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
    return pending;
  }

  async function embed(texts: string[]) {
    const model = await load();
    const result = await model(texts, { pooling: 'mean', normalize: true });
    const dimensions = result.dims.at(-1)!;
    const data = result.data as Float32Array;
    try {
      return texts.map((_, index) => data.slice(index * dimensions, (index + 1) * dimensions));
    } finally {
      result.dispose();
    }
  }

  return async (question, passages, signal) => {
    if (!passages.length) return [];
    signal.throwIfAborted();
    const [query] = await embed([`query: ${question}`]);
    const vectors = new Map<string, Float32Array>();
    passages.forEach(({ key }) => {
      const vector = documentVectors.get(key);
      if (vector) vectors.set(key, vector);
    });
    const missing = passages.filter(passage => !vectors.has(passage.key));
    for (let index = 0; index < missing.length; index += batchSize) {
      signal.throwIfAborted();
      const batch = missing.slice(index, index + batchSize);
      const encoded = await embed(batch.map(passage => `passage: ${passage.text}`));
      batch.forEach((passage, offset) => {
        vectors.set(passage.key, encoded[offset]);
        documentVectors.set(passage.key, encoded[offset]);
      });
      while (documentVectors.size > cacheSize) documentVectors.delete(documentVectors.keys().next().value!);
    }
    signal.throwIfAborted();
    return passages.map(passage => {
      const vector = vectors.get(passage.key)!;
      return vector.reduce((similarity, value, index) => similarity + value * query[index], 0);
    });
  };
}
