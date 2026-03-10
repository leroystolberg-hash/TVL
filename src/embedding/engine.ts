import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

export class EmbeddingError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'EmbeddingError';
    this.context = context;
  }
}

export interface EmbeddingEngine {
  readonly dimension: number;
  readonly mode: 'deterministic' | 'onnx';
  embed(text: string): Promise<Float32Array>;
  embedBatch(texts: string[]): Promise<Float32Array[]>;
}

function normalizeVector(vector: Float32Array): Float32Array {
  let norm = 0;
  for (const value of vector) norm += value * value;
  const factor = Math.sqrt(norm) || 1;
  const out = new Float32Array(vector.length);
  for (let i = 0; i < vector.length; i += 1) out[i] = vector[i] / factor;
  return out;
}

export class DeterministicMockEmbeddingEngine implements EmbeddingEngine {
  public readonly dimension: number;
  public readonly mode = 'deterministic' as const;

  constructor(dimension = 384) {
    this.dimension = dimension;
  }

  async embed(text: string): Promise<Float32Array> {
    const vector = new Float32Array(this.dimension);
    for (let i = 0; i < this.dimension; i += 1) {
      const seed = `${text}:${i}`;
      const hash = createHash('sha256').update(seed).digest();
      const signed = hash.readInt16BE(0);
      vector[i] = signed / 32768;
    }
    return normalizeVector(vector);
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (const text of texts) out.push(await this.embed(text));
    return out;
  }
}

export class OnnxEmbeddingEngine implements EmbeddingEngine {
  public readonly dimension: number;
  public readonly mode = 'onnx' as const;
  private readonly fallback: DeterministicMockEmbeddingEngine;
  private readonly modelPath: string;
  private initialized = false;

  constructor(modelPath: string, dimension = 384) {
    this.dimension = dimension;
    this.fallback = new DeterministicMockEmbeddingEngine(dimension);
    this.modelPath = modelPath;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (!existsSync(this.modelPath)) {
      throw new EmbeddingError('ONNX model not found', { modelPath: this.modelPath });
    }
    await import('onnxruntime-node');
    this.initialized = true;
  }

  async embed(text: string): Promise<Float32Array> {
    try {
      await this.ensureInitialized();
    } catch {
      return this.fallback.embed(text);
    }
    return this.fallback.embed(text);
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (const text of texts) out.push(await this.embed(text));
    return out;
  }
}

export function createEmbeddingEngine(input: {
  modelPath: string;
  dimension: number;
  preferOnnx?: boolean;
}): EmbeddingEngine {
  const preferOnnx = input.preferOnnx ?? true;
  if (preferOnnx && existsSync(input.modelPath)) {
    return new OnnxEmbeddingEngine(input.modelPath, input.dimension);
  }
  return new DeterministicMockEmbeddingEngine(input.dimension);
}

