import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';

import type * as OnnxRuntime from 'onnxruntime-node';

import { WordPieceTokenizer } from './tokenizer.js';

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
  private readonly modelPath: string;
  private readonly tokenizerPath: string;
  private readonly maxLength: number;
  private initialized = false;
  private session: OnnxRuntime.InferenceSession | null = null;
  private ort: typeof OnnxRuntime | null = null;
  private tokenizer: WordPieceTokenizer | null = null;

  constructor(modelPath: string, dimension = 384, tokenizerPath?: string, maxLength = 256) {
    this.dimension = dimension;
    this.modelPath = modelPath;
    this.tokenizerPath = tokenizerPath ?? resolve(dirname(modelPath), 'tokenizer.json');
    this.maxLength = maxLength;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (!existsSync(this.modelPath)) {
      throw new EmbeddingError('ONNX model not found', { modelPath: this.modelPath });
    }
    if (!existsSync(this.tokenizerPath)) {
      throw new EmbeddingError('Tokenizer file not found', { tokenizerPath: this.tokenizerPath });
    }
    const ort = await import('onnxruntime-node');
    this.ort = ort;
    this.session = await ort.InferenceSession.create(this.modelPath);
    this.tokenizer = await WordPieceTokenizer.fromFile(this.tokenizerPath);
    this.initialized = true;
  }

  private makeIntTensor(values: number[], dims: readonly number[]): OnnxRuntime.Tensor {
    if (!this.ort) throw new EmbeddingError('ONNX runtime not initialized');
    return new this.ort.Tensor('int64', BigInt64Array.from(values, (value) => BigInt(value)), dims);
  }

  private pickEmbeddingTensor(
    outputs: Record<string, OnnxRuntime.Tensor>,
  ): OnnxRuntime.Tensor {
    const preferred = Object.values(outputs).find((tensor) => {
      const dims = tensor.dims;
      if (dims.length !== 3) return false;
      const hidden = dims[2];
      return typeof hidden === 'number' && hidden === this.dimension;
    });
    if (preferred) return preferred;
    const first = Object.values(outputs)[0];
    if (!first) {
      throw new EmbeddingError('ONNX inference returned no outputs');
    }
    return first;
  }

  private asFloat32(data: unknown): Float32Array {
    if (data instanceof Float32Array) return data;
    if (data instanceof Float64Array) return Float32Array.from(data);
    if (data instanceof Int32Array) return Float32Array.from(data);
    if (data instanceof Int16Array) return Float32Array.from(data);
    if (data instanceof Int8Array) return Float32Array.from(data);
    if (data instanceof Uint32Array) return Float32Array.from(data);
    if (data instanceof Uint16Array) return Float32Array.from(data);
    if (data instanceof Uint8Array) return Float32Array.from(data);
    if (Array.isArray(data) && data.every((item) => typeof item === 'number')) {
      return Float32Array.from(data);
    }
    throw new EmbeddingError('Unsupported ONNX output type');
  }

  private meanPool(
    tokenEmbeddings: Float32Array,
    dims: readonly number[],
    attentionMask: number[],
  ): Float32Array {
    if (dims.length !== 3) {
      throw new EmbeddingError('Unexpected ONNX output shape', { dims: Array.from(dims) });
    }
    const batch = dims[0];
    const sequenceLength = dims[1];
    const hidden = dims[2];
    if (batch !== 1) {
      throw new EmbeddingError('Only batch size 1 is supported', { batch });
    }
    if (hidden !== this.dimension) {
      throw new EmbeddingError('Embedding dimension mismatch', {
        expected: this.dimension,
        actual: hidden,
      });
    }
    const pooled = new Float32Array(this.dimension);
    let tokenCount = 0;
    const usableTokens = Math.min(sequenceLength, attentionMask.length);
    for (let tokenIndex = 0; tokenIndex < usableTokens; tokenIndex += 1) {
      if (attentionMask[tokenIndex] === 0) continue;
      tokenCount += 1;
      const base = tokenIndex * this.dimension;
      for (let dim = 0; dim < this.dimension; dim += 1) {
        pooled[dim] += tokenEmbeddings[base + dim];
      }
    }
    const denominator = tokenCount === 0 ? 1 : tokenCount;
    for (let dim = 0; dim < pooled.length; dim += 1) {
      pooled[dim] /= denominator;
    }
    return normalizeVector(pooled);
  }

  async embed(text: string): Promise<Float32Array> {
    await this.ensureInitialized();
    if (!this.session || !this.tokenizer) {
      throw new EmbeddingError('ONNX embedding engine initialization incomplete');
    }

    const encoded = this.tokenizer.encode(text, this.maxLength);
    const dims = [1, encoded.inputIds.length];
    const feeds: Record<string, OnnxRuntime.Tensor> = {};

    const inputNames = this.session.inputNames;
    const inputIdsName =
      inputNames.find((name) => name === 'input_ids') ??
      inputNames.find((name) => name.includes('input')) ??
      inputNames[0];
    if (!inputIdsName) {
      throw new EmbeddingError('ONNX model does not expose input tensor names');
    }
    feeds[inputIdsName] = this.makeIntTensor(
      encoded.inputIds,
      dims,
    );

    const attentionMaskName = inputNames.find((name) => name.includes('attention_mask'));
    if (attentionMaskName) {
      feeds[attentionMaskName] = this.makeIntTensor(
        encoded.attentionMask,
        dims,
      );
    }

    const tokenTypeIdsName = inputNames.find((name) => name.includes('token_type_ids'));
    if (tokenTypeIdsName) {
      feeds[tokenTypeIdsName] = this.makeIntTensor(
        encoded.tokenTypeIds,
        dims,
      );
    }

    const outputs = await this.session.run(feeds);
    const embeddingTensor = this.pickEmbeddingTensor(outputs);
    const tokenEmbeddings = this.asFloat32(embeddingTensor.data);
    return this.meanPool(tokenEmbeddings, embeddingTensor.dims, encoded.attentionMask);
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
  tokenizerPath?: string;
  maxLength?: number;
}): EmbeddingEngine {
  const preferOnnx = input.preferOnnx ?? true;
  if (preferOnnx) {
    return new OnnxEmbeddingEngine(
      input.modelPath,
      input.dimension,
      input.tokenizerPath,
      input.maxLength,
    );
  }
  return new DeterministicMockEmbeddingEngine(input.dimension);
}
