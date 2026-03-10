import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { TvlConfig } from '../../src/config/types.js';
import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { TvlCore } from '../../src/index.js';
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
      minExecutionsToCompile: 100,
      confidenceDecayAlpha: 0.01,
      deactivationThreshold: 0.7,
      deletionThreshold: 0.3,
      patternCheckInterval: 100,
      patternCheckIntervalSecs: 3600,
    },
  };
}

function findCounter(
  counters: ReturnType<TvlCore['getMetricsSnapshot']>['counters'],
  name: string,
  labels: Record<string, string>,
): number {
  return (
    counters.find(
      (sample) =>
        sample.name === name &&
        Object.entries(labels).every(([key, value]) => sample.labels[key] === value),
    )?.value ?? 0
  );
}

describe('Observability integration', () => {
  it('increments required metrics and populates histogram/gauge data', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-metrics-'));
    const core = new TvlCore({
      config: config(resolve(dir, 'tvl.db')),
      embeddingEngine: new DeterministicMockEmbeddingEngine(384),
    });

    await core.registerServer({
      id: 'srv-metrics',
      name: 'srv-metrics',
      transport: { type: 'stdio' },
      runtime: { runtime: 'node', command: 'node', args: ['-e', NODE_MOCK_SERVER_SOURCE] },
    });

    for (let i = 0; i < 5; i += 1) {
      const result = await core.execute({
        action: VirtualAction.Send,
        via: 'email',
        target: `user${i}@example.com`,
        content: `hello-${i}`,
        context: { sessionId: 'metrics', userId: 'user', timestamp: Date.now() + i },
      });
      expect(result.status.type).toBe('success');
    }

    await core.getStatus();
    const snapshot = core.getMetricsSnapshot();

    expect(findCounter(snapshot.counters, 'tvl_vti_calls_total', { action: 'send', status: 'success' })).toBe(5);
    expect(
      snapshot.counters.some((sample) => sample.name === 'tvl_tlb_lookups_total' && sample.value > 0),
    ).toBe(true);
    expect(
      snapshot.histograms.some(
        (sample) => sample.name === 'tvl_vti_latency_ms' && sample.summary.count >= 5,
      ),
    ).toBe(true);
    expect(snapshot.gauges.some((sample) => sample.name === 'tvl_tlb_size' && sample.value > 0)).toBe(true);

    await core.shutdown();
  });
});
