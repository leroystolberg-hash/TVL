import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { TvlConfig } from '../../src/config/types.js';
import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { TvlCore } from '../../src/index.js';
import type { ProcessManager } from '../../src/process/manager.js';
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
    process: { maxManagedProcesses: 50, healthCheckIntervalSecs: 1, maxRestartCount: 5, restartBackoffMs: [100, 500] },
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

describe('Health monitoring integration', () => {
  it('detects dead process and restarts it during health check cycle', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-health-'));
    const core = new TvlCore({
      config: config(resolve(dir, 'tvl.db')),
      embeddingEngine: new DeterministicMockEmbeddingEngine(384),
    });
    const serverId = 'health-srv';
    await core.registerServer({
      id: serverId,
      name: serverId,
      transport: { type: 'stdio' },
      runtime: { runtime: 'node', command: 'node', args: ['-e', NODE_MOCK_SERVER_SOURCE] },
    });

    const manager = (core as unknown as { processManager: ProcessManager }).processManager;
    const before = manager.get(serverId);
    if (!before || !before.process.pid) throw new Error('missing managed process');
    const oldPid = before.process.pid;

    await core.healthCheckOnce();
    process.kill(oldPid, 'SIGKILL');
    await new Promise((resolve) => setTimeout(resolve, 120));
    await core.healthCheckOnce();

    const after = manager.get(serverId);
    if (!after || !after.process.pid) throw new Error('missing restarted process');
    expect(after.process.pid).not.toBe(oldPid);

    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'health@test.com',
      content: 'post-restart',
      context: { sessionId: 'health', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('success');
    await core.shutdown();
  });
});
