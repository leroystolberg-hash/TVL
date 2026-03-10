import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { OnnxEmbeddingEngine } from '../../src/embedding/engine.js';

function l2Norm(vector: Float32Array): number {
  let sum = 0;
  for (const value of vector) {
    sum += value * value;
  }
  return Math.sqrt(sum);
}

const modelPath =
  process.env.TVL_ONNX_MODEL_PATH ??
  resolve(homedir(), '.local/share/tvl/models/all-MiniLM-L6-v2.onnx');
const tokenizerPath =
  process.env.TVL_ONNX_TOKENIZER_PATH ?? resolve(dirname(modelPath), 'tokenizer.json');
const hasModel = existsSync(modelPath) && existsSync(tokenizerPath);

describe('OnnxEmbeddingEngine integration', () => {
  (hasModel ? it : it.skip)(
    'runs real ONNX inference and returns normalized vectors',
    async () => {
      const engine = new OnnxEmbeddingEngine(modelPath, 384, tokenizerPath);
      const first = await engine.embed('send email to alice');
      const second = await engine.embed('fetch markdown file from workspace');

      expect(first).toHaveLength(384);
      expect(second).toHaveLength(384);
      expect(l2Norm(first)).toBeCloseTo(1, 3);
      expect(l2Norm(second)).toBeCloseTo(1, 3);

      const equal = first.every((value, index) => value === second[index]);
      expect(equal).toBe(false);
    },
  );
});
