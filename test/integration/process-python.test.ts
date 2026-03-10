import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { TvlConfig } from '../../src/config/types.js';
import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { TvlCore } from '../../src/index.js';
import { VirtualAction } from '../../src/vti/actions.js';

function hasCmd(cmd: string): boolean {
  try {
    execFileSync('bash', ['-lc', `command -v ${cmd}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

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

async function setupPythonCore(name: string): Promise<TvlCore> {
  const dir = mkdtempSync(resolve(tmpdir(), `tvl-py-${name}-`));
  const core = new TvlCore({
    config: config(resolve(dir, 'tvl.db')),
    embeddingEngine: new DeterministicMockEmbeddingEngine(384),
  });
  await core.registerServer({
    id: `py-${name}`,
    name: `py-${name}`,
    transport: { type: 'stdio' },
    runtime: {
      runtime: 'python',
      command: 'python3',
      args: [resolve(process.cwd(), 'test/fixtures/mock-mcp-server.py')],
    },
  });
  return core;
}

const pyIt = hasCmd('python3') ? it : it.skip;

describe('Python MCP process integration (full pipeline)', () => {
  pyIt('register -> execute send -> success', async () => {
    const core = await setupPythonCore('happy');
    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'test@test.com',
      content: 'hello',
      context: { sessionId: 'py-1', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('success');
    expect(result.meta.resolvedTool).toContain('mock.send');
    await core.shutdown();
  });

  pyIt('second identical call resolves via TLB hit', async () => {
    const core = await setupPythonCore('tlb');
    const call = {
      action: VirtualAction.Send,
      via: 'email' as const,
      target: 'test@test.com',
      content: 'hello',
      context: { sessionId: 'py-2', userId: 'u1', timestamp: Date.now() },
    };
    const first = await core.execute(call);
    const second = await core.execute({ ...call, context: { ...call.context, timestamp: Date.now() + 1 } });
    expect(first.status.type).toBe('success');
    expect(second.status.type).toBe('success');
    expect(second.meta.resolutionSource).toBe('tlb_hit');
    await core.shutdown();
  });

  pyIt('server-side tool failure returns graceful execution error', async () => {
    const core = await setupPythonCore('error');
    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'test@test.com',
      content: '__FAIL__',
      context: { sessionId: 'py-3', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('error');
    await core.shutdown();
  });
});
