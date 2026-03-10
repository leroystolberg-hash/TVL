import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { embedBatch } from '../../src/embedding/batch.js';
import { EmbeddingCache } from '../../src/embedding/cache.js';
import {
  createEmbeddingEngine,
  DeterministicMockEmbeddingEngine,
  OnnxEmbeddingEngine,
} from '../../src/embedding/engine.js';

describe('Embedding', () => {
  it('returns deterministic normalized vectors', async () => {
    const engine = new DeterministicMockEmbeddingEngine(16);
    const a = await engine.embed('hello');
    const b = await engine.embed('hello');
    expect(a).toEqual(b);
    expect(a).toHaveLength(16);
    const norm = Math.sqrt(Array.from(a).reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 5);
  });

  it('memoizes vectors in cache and supports clear', async () => {
    const engine = {
      dimension: 3,
      mode: 'deterministic' as const,
      embed: vi.fn(async () => new Float32Array([1, 0, 0])),
      embedBatch: vi.fn(async (texts: string[]) => texts.map(() => new Float32Array([1, 0, 0]))),
    };
    const cache = new EmbeddingCache(engine);
    const first = await cache.get('a');
    const second = await cache.get('a');
    expect(first).toBe(second);
    expect(engine.embed).toHaveBeenCalledTimes(1);
    expect(cache.size()).toBe(1);
    cache.clear();
    expect(cache.size()).toBe(0);
  });

  it('delegates batched embeddings', async () => {
    const engine = new DeterministicMockEmbeddingEngine(8);
    const vectors = await embedBatch(engine, ['x', 'y']);
    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toHaveLength(8);
  });

  it('builds deterministic engine by default and onnx engine when file exists', () => {
    const deterministic = createEmbeddingEngine({
      modelPath: '/tmp/does-not-exist.onnx',
      dimension: 8,
      preferOnnx: true,
    });
    expect(deterministic.mode).toBe('deterministic');

    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-onnx-'));
    const modelPath = resolve(dir, 'model.onnx');
    writeFileSync(modelPath, 'not-a-real-model');
    const maybeOnnx = createEmbeddingEngine({
      modelPath,
      dimension: 8,
      preferOnnx: true,
    });
    expect(maybeOnnx.mode).toBe('onnx');
  });

  it('falls back to deterministic output when onnx model is missing', async () => {
    const engine = new OnnxEmbeddingEngine('/tmp/missing-model.onnx', 8);
    const one = await engine.embed('fallback');
    expect(one).toHaveLength(8);
    const many = await engine.embedBatch(['a', 'b']);
    expect(many).toHaveLength(2);
    expect(many[0]).toHaveLength(8);
  });
});
