import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { TvlConfig } from '../../src/config/types.js';
import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { TvlCore } from '../../src/index.js';
import { VirtualAction } from '../../src/vti/actions.js';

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
      patternCheckInterval: 100,
      patternCheckIntervalSecs: 3600,
    },
  };
}

function singleToolMockSource(description: string): string {
  return `
const { createInterface } = require('node:readline');
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(message) { process.stdout.write(JSON.stringify(message) + '\\n'); }
const tools = [{
  name: 'dispatch',
  description: ${JSON.stringify(description)},
  inputSchema: {
    type: 'object',
    properties: { to: { type: 'string' }, body: { type: 'string' } },
    required: ['to', 'body'],
  },
}];
rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { capabilities: {}, protocolVersion: '2025-11-01' } });
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools } });
  } else if (req.method === 'tools/call') {
    send({ jsonrpc: '2.0', id: req.id, result: { ok: true, name: req.params?.name, args: req.params?.arguments ?? {} } });
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'method not found' } });
  }
});
`;
}

describe('Capability selection integration', () => {
  it('chooses best server/tool among multiple candidates', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-cap-'));
    const core = new TvlCore({
      config: config(resolve(dir, 'tvl.db')),
      embeddingEngine: new DeterministicMockEmbeddingEngine(384),
    });

    await core.registerServer({
      id: 'srv-email',
      name: 'srv-email',
      transport: { type: 'stdio' },
      runtime: { runtime: 'node', command: 'node', args: ['-e', singleToolMockSource('send email message')] },
    });
    await core.registerServer({
      id: 'srv-slack',
      name: 'srv-slack',
      transport: { type: 'stdio' },
      runtime: { runtime: 'node', command: 'node', args: ['-e', singleToolMockSource('send slack message')] },
    });
    await core.registerServer({
      id: 'srv-generic',
      name: 'srv-generic',
      transport: { type: 'stdio' },
      runtime: { runtime: 'node', command: 'node', args: ['-e', singleToolMockSource('send notification')] },
    });

    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'user@example.com',
      content: 'hello',
      context: { sessionId: 'cap', userId: 'u', timestamp: Date.now() },
    });

    expect(result.status.type).toBe('success');
    expect(result.meta?.resolvedServer).toBe('srv-email');
    expect(result.meta?.resolvedTool).toContain('dispatch');
    await core.shutdown();
  });
});
