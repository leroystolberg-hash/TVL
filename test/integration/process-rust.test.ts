import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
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

let rustBin: string | null = null;
let goBin: string | null = null;

function ensureRustBinary(): string {
  if (rustBin && existsSync(rustBin)) return rustBin;
  const outDir = mkdtempSync(resolve(tmpdir(), 'tvl-rust-bin-'));
  const source = resolve(process.cwd(), 'test/fixtures/mock-mcp-server.rs');
  const bin = resolve(outDir, 'mock-rust-server');
  execFileSync('rustc', [source, '-O', '-o', bin], { stdio: 'inherit' });
  rustBin = bin;
  return bin;
}

function ensureGoBinary(): string {
  if (goBin && existsSync(goBin)) return goBin;
  const outDir = mkdtempSync(resolve(tmpdir(), 'tvl-go-bin-'));
  const source = resolve(process.cwd(), 'test/fixtures/mock-mcp-server.go');
  const bin = resolve(outDir, 'mock-go-server');
  execFileSync('go', ['build', '-o', bin, source], { stdio: 'inherit' });
  goBin = bin;
  return bin;
}

async function setupCore(
  runtimeName: 'rust' | 'go',
  serverSuffix: string,
  runtimePath: string,
): Promise<TvlCore> {
  const dir = mkdtempSync(resolve(tmpdir(), `tvl-${runtimeName}-${serverSuffix}-`));
  const core = new TvlCore({
    config: config(resolve(dir, 'tvl.db')),
    embeddingEngine: new DeterministicMockEmbeddingEngine(384),
  });
  await core.registerServer({
    id: `${runtimeName}-${serverSuffix}`,
    name: `${runtimeName}-${serverSuffix}`,
    transport: { type: 'stdio' },
    runtime:
      runtimeName === 'rust'
        ? { runtime: 'rust', path: runtimePath }
        : { runtime: 'go', path: runtimePath },
  });
  return core;
}

const rustIt = hasCmd('rustc') ? it : it.skip;
const goIt = hasCmd('go') ? it : it.skip;

describe('Rust MCP process integration (full pipeline)', () => {
  rustIt('register -> execute send -> success', async () => {
    const core = await setupCore('rust', 'happy', ensureRustBinary());
    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'rust@test.com',
      content: 'hello',
      context: { sessionId: 'rust-1', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('success');
    await core.shutdown();
  });

  rustIt('second identical call resolves via TLB hit', async () => {
    const core = await setupCore('rust', 'tlb', ensureRustBinary());
    const call = {
      action: VirtualAction.Send,
      via: 'email' as const,
      target: 'rust@test.com',
      content: 'hello',
      context: { sessionId: 'rust-2', userId: 'u1', timestamp: Date.now() },
    };
    await core.execute(call);
    const second = await core.execute({ ...call, context: { ...call.context, timestamp: Date.now() + 1 } });
    expect(second.status.type).toBe('success');
    expect(second.meta.resolutionSource).toBe('tlb_hit');
    await core.shutdown();
  });

  rustIt('server-side tool failure returns graceful execution error', async () => {
    const core = await setupCore('rust', 'error', ensureRustBinary());
    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'rust@test.com',
      content: '__FAIL__',
      context: { sessionId: 'rust-3', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('error');
    await core.shutdown();
  });
});

describe('Go MCP process integration (full pipeline)', () => {
  goIt('register -> execute send -> success', async () => {
    const core = await setupCore('go', 'happy', ensureGoBinary());
    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'go@test.com',
      content: 'hello',
      context: { sessionId: 'go-1', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('success');
    await core.shutdown();
  });

  goIt('second identical call resolves via TLB hit', async () => {
    const core = await setupCore('go', 'tlb', ensureGoBinary());
    const call = {
      action: VirtualAction.Send,
      via: 'email' as const,
      target: 'go@test.com',
      content: 'hello',
      context: { sessionId: 'go-2', userId: 'u1', timestamp: Date.now() },
    };
    await core.execute(call);
    const second = await core.execute({ ...call, context: { ...call.context, timestamp: Date.now() + 1 } });
    expect(second.status.type).toBe('success');
    expect(second.meta.resolutionSource).toBe('tlb_hit');
    await core.shutdown();
  });

  goIt('server-side tool failure returns graceful execution error', async () => {
    const core = await setupCore('go', 'error', ensureGoBinary());
    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'go@test.com',
      content: '__FAIL__',
      context: { sessionId: 'go-3', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('error');
    await core.shutdown();
  });
});
