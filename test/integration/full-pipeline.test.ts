import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { TvlCore } from '../../src/index.js';
import type { TvlConfig } from '../../src/config/types.js';
import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { VirtualAction } from '../../src/vti/actions.js';
import { NODE_MOCK_SERVER_SOURCE } from '../fixtures/mock-mcp-server.js';

function testConfig(dbPath: string): TvlConfig {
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
      llmMaxTokens: 32,
      llmTimeoutMs: 500,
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
      minExecutionsToCompile: 2,
      confidenceDecayAlpha: 0.01,
      deactivationThreshold: 0.7,
      deletionThreshold: 0.3,
      patternCheckInterval: 2,
      patternCheckIntervalSecs: 3600,
    },
  };
}

describe('Full pipeline integration', () => {
  it('TLB miss then TLB hit on repeated call', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-full-'));
    const core = new TvlCore({
      config: testConfig(resolve(dir, 'tvl.db')),
      embeddingEngine: new DeterministicMockEmbeddingEngine(384),
    });
    await core.registerServer({
      id: 'srv',
      name: 'srv',
      transport: { type: 'stdio' },
      runtime: { runtime: 'node', command: 'node', args: ['-e', NODE_MOCK_SERVER_SOURCE] },
    });

    const first = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'alice@example.com',
      content: 'hello',
      context: { sessionId: 's1', userId: 'u1', timestamp: Date.now() },
    });
    expect(first.status.type).toBe('success');

    const second = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'alice@example.com',
      content: 'hello',
      context: { sessionId: 's1', userId: 'u1', timestamp: Date.now() },
    });
    expect(second.status.type).toBe('success');
    const status = await core.getStatus();
    expect(status.tlbSize).toBeGreaterThan(0);
    expect(status.tlbHitRate).toBeGreaterThan(0);
    await core.shutdown();
  });

  it('recovers after server crash by restarting process', async () => {
    const crashyServerSource = `
const { createInterface } = require('node:readline');
let called = false;
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) { process.stdout.write(JSON.stringify(msg) + '\\n'); }
rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === 'initialize') send({ jsonrpc: '2.0', id: req.id, result: { capabilities: {}, protocolVersion: '2025-11-01' } });
  else if (req.method === 'tools/list') send({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'mock.send', description: 'send email', inputSchema: { type: 'object', properties: { to: {type:'string'}, body:{type:'string'} }, required: ['to','body'] } }] } });
  else if (req.method === 'tools/call') { send({ jsonrpc: '2.0', id: req.id, result: { ok: true } }); if (!called) { called = true; process.exit(1); } }
});
`;
    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-restart-'));
    const core = new TvlCore({
      config: testConfig(resolve(dir, 'tvl.db')),
      embeddingEngine: new DeterministicMockEmbeddingEngine(384),
    });
    await core.registerServer({
      id: 'srv2',
      name: 'srv2',
      transport: { type: 'stdio' },
      runtime: { runtime: 'node', command: 'node', args: ['-e', crashyServerSource] },
    });
    const one = await core.execute({ action: VirtualAction.Send, via: 'email', target: 'a', content: 'b' });
    await new Promise((resolve) => setTimeout(resolve, 120));
    const two = await core.execute({ action: VirtualAction.Send, via: 'email', target: 'a', content: 'b' });
    expect(one.status.type).toBe('success');
    expect(two.status.type).toBe('success');
    await core.shutdown();
  });
});
