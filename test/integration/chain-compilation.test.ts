import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TvlCore } from '../../src/index.js';
import type { TvlConfig } from '../../src/config/types.js';
import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { VirtualAction } from '../../src/vti/actions.js';
import { NODE_MOCK_SERVER_SOURCE } from '../fixtures/mock-mcp-server.js';

function config(dbPath: string): TvlConfig {
  return {
    core: { logLevel: 'error', dbPath },
    tlb: { capacity: 128, flushIntervalSecs: 60, pinThreshold: 100, staleThreshold: 0.5 },
    mmu: {
      embeddingModelPath: '/tmp/missing.onnx',
      embeddingDimension: 384,
      maxCandidates: 20,
      minMatchScore: 0.1,
      llmEndpoint: 'http://127.0.0.1:65500',
      llmModel: 'mock',
      llmMaxTokens: 16,
      llmTimeoutMs: 300,
    },
    registry: { schemaCheckIntervalSecs: 300, embeddingBatchSize: 32 },
    process: { maxManagedProcesses: 50, healthCheckIntervalSecs: 30, maxRestartCount: 5, restartBackoffMs: [100, 500] },
    transport: {
      connectionTimeoutMs: 5000,
      requestTimeoutMs: 30000,
      idleTimeoutMs: 300000,
      circuitBreakerThreshold: 5,
      circuitBreakerCooldownMs: 100,
    },
    auth: { encryptionKeySource: 'env', tokenRefreshThresholdSecs: 300, encryptionPassphraseEnv: 'TVL_TEST_KEY' },
    compiler: {
      minExecutionsToCompile: 10,
      confidenceDecayAlpha: 0.01,
      deactivationThreshold: 0.7,
      deletionThreshold: 0.3,
      patternCheckInterval: 1,
      patternCheckIntervalSecs: 3600,
    },
  };
}

describe('Chain compilation integration', () => {
  it('compiles chains after repeated sequences', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-chain-'));
    const core = new TvlCore({
      config: config(resolve(dir, 'tvl.db')),
      embeddingEngine: new DeterministicMockEmbeddingEngine(384),
    });
    await core.registerServer({
      id: 'srv-chain',
      name: 'srv-chain',
      transport: { type: 'stdio' },
      runtime: { runtime: 'node', command: 'node', args: ['-e', NODE_MOCK_SERVER_SOURCE] },
    });
    for (let i = 0; i < 11; i += 1) {
      const out = await core.execute({
        action: VirtualAction.Send,
        via: 'email',
        target: 'alice@example.com',
        content: `hello ${i}`,
        context: { sessionId: 'seq-1', userId: 'u1', timestamp: Date.now() + i },
      });
      expect(out.status.type).toBe('success');
    }
    const chains = await core.listChains();
    expect(chains.length).toBeGreaterThan(0);
    const compiled = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'alice@example.com',
      content: 'compiled path',
      context: { sessionId: 'seq-1', userId: 'u1', timestamp: Date.now() + 1000 },
    });
    expect(compiled.status.type).toBe('success');
    expect(compiled.meta.resolutionSource).toBe('compiled_chain');
    await core.shutdown();
  });
});
