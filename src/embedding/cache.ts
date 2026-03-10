import type { EmbeddingEngine } from './engine.js';

export class EmbeddingCache {
  private readonly cache = new Map<string, Float32Array>();
  private readonly engine: EmbeddingEngine;

  constructor(engine: EmbeddingEngine) {
    this.engine = engine;
  }

  async get(text: string): Promise<Float32Array> {
    const cached = this.cache.get(text);
    if (cached) return cached;
    const vector = await this.engine.embed(text);
    this.cache.set(text, vector);
    return vector;
  }

  size(): number {
    return this.cache.size;
  }

  clear(): void {
    this.cache.clear();
  }
}

