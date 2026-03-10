import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ortMock = vi.hoisted(() => {
  class Tensor {
    public readonly type: string;
    public readonly data: unknown;
    public readonly dims: readonly number[];

    constructor(type: string, data: unknown, dims: readonly number[]) {
      this.type = type;
      this.data = data;
      this.dims = dims;
    }
  }

  return {
    Tensor,
    state: {
      inputNames: ['input_ids', 'attention_mask', 'token_type_ids'] as string[],
      createCalls: 0,
      lastFeeds: null as Record<string, unknown> | null,
      runImpl: async (_feeds: Record<string, unknown>) =>
        ({
          last_hidden_state: {
            dims: [1, 4, 4],
            data: new Float32Array([
              1, 0, 0, 0, //
              0, 1, 0, 0, //
              0, 0, 1, 0, //
              0, 0, 0, 1,
            ]),
          },
        }) as Record<string, { dims: readonly number[]; data: unknown }>,
    },
  };
});

vi.mock('onnxruntime-node', () => ({
  InferenceSession: {
    create: async (_modelPath: string) => {
      ortMock.state.createCalls += 1;
      return {
        inputNames: [...ortMock.state.inputNames],
        run: async (feeds: Record<string, unknown>) => {
          ortMock.state.lastFeeds = feeds;
          return ortMock.state.runImpl(feeds);
        },
      };
    },
  },
  Tensor: ortMock.Tensor,
}));

import { EmbeddingError, OnnxEmbeddingEngine } from '../../src/embedding/engine.js';

function createTokenizerJson(path: string): void {
  writeFileSync(
    path,
    JSON.stringify({
      model: {
        unk_token: '[UNK]',
        vocab: {
          '[PAD]': 0,
          '[UNK]': 100,
          '[CLS]': 101,
          '[SEP]': 102,
          hello: 200,
          world: 201,
        },
      },
      added_tokens: [],
    }),
    'utf8',
  );
}

describe('OnnxEmbeddingEngine (mocked runtime)', () => {
  let tempDir: string;
  let modelPath: string;
  let tokenizerPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(resolve(tmpdir(), 'tvl-onnx-mock-'));
    modelPath = resolve(tempDir, 'model.onnx');
    tokenizerPath = resolve(tempDir, 'tokenizer.json');
    writeFileSync(modelPath, 'stub', 'utf8');
    createTokenizerJson(tokenizerPath);

    ortMock.state.inputNames = ['input_ids', 'attention_mask', 'token_type_ids'];
    ortMock.state.createCalls = 0;
    ortMock.state.lastFeeds = null;
    ortMock.state.runImpl = async () => ({
      last_hidden_state: {
        dims: [1, 4, 4],
        data: new Float32Array([
          1, 0, 0, 0, //
          0, 1, 0, 0, //
          0, 0, 1, 0, //
          0, 0, 0, 1,
        ]),
      },
    });
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('runs inference and reuses initialized session', async () => {
    const engine = new OnnxEmbeddingEngine(modelPath, 4, tokenizerPath, 4);
    const first = await engine.embed('hello world');
    const second = await engine.embed('world hello');

    expect(first).toHaveLength(4);
    expect(second).toHaveLength(4);
    const norm = Math.sqrt(Array.from(first).reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 6);
    expect(ortMock.state.createCalls).toBe(1);
    expect(ortMock.state.lastFeeds).toMatchObject({
      input_ids: expect.objectContaining({ dims: [1, 4] }),
      attention_mask: expect.objectContaining({ dims: [1, 4] }),
      token_type_ids: expect.objectContaining({ dims: [1, 4] }),
    });
  });

  it('embeds batch with one session initialization', async () => {
    const engine = new OnnxEmbeddingEngine(modelPath, 4, tokenizerPath, 4);
    const out = await engine.embedBatch(['hello', 'world']);
    expect(out).toHaveLength(2);
    expect(out[0]).toHaveLength(4);
    expect(out[1]).toHaveLength(4);
    expect(ortMock.state.createCalls).toBe(1);
  });

  it('throws when tokenizer file is missing', async () => {
    const engine = new OnnxEmbeddingEngine(modelPath, 4, resolve(tempDir, 'missing-tokenizer.json'), 4);
    await expect(engine.embed('hello')).rejects.toMatchObject<Partial<EmbeddingError>>({
      name: 'EmbeddingError',
      message: 'Tokenizer file not found',
    });
  });

  it('throws when model has no known input tensor names', async () => {
    ortMock.state.inputNames = [];
    const engine = new OnnxEmbeddingEngine(modelPath, 4, tokenizerPath, 4);
    await expect(engine.embed('hello')).rejects.toMatchObject<Partial<EmbeddingError>>({
      message: 'ONNX model does not expose input tensor names',
    });
  });

  it('throws when inference returns empty outputs', async () => {
    ortMock.state.runImpl = async () => ({});
    const engine = new OnnxEmbeddingEngine(modelPath, 4, tokenizerPath, 4);
    await expect(engine.embed('hello')).rejects.toMatchObject<Partial<EmbeddingError>>({
      message: 'ONNX inference returned no outputs',
    });
  });

  it('throws on unsupported tensor output type', async () => {
    ortMock.state.runImpl = async () => ({
      last_hidden_state: {
        dims: [1, 4, 4],
        data: new BigInt64Array(16),
      },
    });
    const engine = new OnnxEmbeddingEngine(modelPath, 4, tokenizerPath, 4);
    await expect(engine.embed('hello')).rejects.toMatchObject<Partial<EmbeddingError>>({
      message: 'Unsupported ONNX output type',
    });
  });

  it('throws on invalid output shape and batch size', async () => {
    ortMock.state.runImpl = async () => ({
      last_hidden_state: {
        dims: [1, 4],
        data: new Float32Array(4),
      },
    });
    const engine = new OnnxEmbeddingEngine(modelPath, 4, tokenizerPath, 4);
    await expect(engine.embed('hello')).rejects.toMatchObject<Partial<EmbeddingError>>({
      message: 'Unexpected ONNX output shape',
    });

    ortMock.state.runImpl = async () => ({
      last_hidden_state: {
        dims: [2, 4, 4],
        data: new Float32Array(32),
      },
    });
    await expect(engine.embed('hello')).rejects.toMatchObject<Partial<EmbeddingError>>({
      message: 'Only batch size 1 is supported',
    });
  });

  it('throws on hidden-size mismatch after output selection fallback', async () => {
    ortMock.state.runImpl = async () => ({
      fallback: {
        dims: [1, 4, 3],
        data: new Int16Array(12),
      },
    });
    const engine = new OnnxEmbeddingEngine(modelPath, 4, tokenizerPath, 4);
    await expect(engine.embed('hello')).rejects.toMatchObject<Partial<EmbeddingError>>({
      message: 'Embedding dimension mismatch',
    });
  });

  it('throws when model file does not exist', async () => {
    const missing = resolve(tempDir, 'does-not-exist.onnx');
    const engine = new OnnxEmbeddingEngine(missing, 4, tokenizerPath, 4);
    await expect(engine.embed('hello')).rejects.toMatchObject<Partial<EmbeddingError>>({
      message: 'ONNX model not found',
    });
  });
});
