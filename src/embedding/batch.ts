import type { EmbeddingEngine } from './engine.js';

export async function embedBatch(engine: EmbeddingEngine, texts: string[]): Promise<Float32Array[]> {
  return engine.embedBatch(texts);
}

