import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import type { TvlConfig } from '../../src/config/types.js';
import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { TvlCore } from '../../src/index.js';
import { VirtualAction } from '../../src/vti/actions.js';

function dockerInfoOk(): boolean {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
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

const dockerDescribe = dockerInfoOk() ? describe : describe.skip;

dockerDescribe('Docker MCP process integration (full pipeline)', () => {
  let image: string;

  beforeAll(() => {
    const dockerConfig = mkdtempSync(resolve(tmpdir(), 'tvl-docker-config-'));
    writeFileSync(resolve(dockerConfig, 'config.json'), '{}');
    process.env.DOCKER_CONFIG = dockerConfig;

    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-docker-mcp-'));
    const dockerfile = `
FROM python:3.12-slim
WORKDIR /app
COPY server.py /app/server.py
CMD ["python3", "-u", "/app/server.py"]
`;
    const serverPy = `import json,sys
def send(m):
    sys.stdout.write(json.dumps(m) + "\\n")
    sys.stdout.flush()

tools = [
    {"name":"mock.send","description":"send email message","inputSchema":{"type":"object","properties":{"to":{"type":"string"},"body":{"type":"string"}},"required":["to","body"]}},
    {"name":"mock.fetch","description":"fetch file content","inputSchema":{"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}}
]

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req = json.loads(line)
    method = req.get("method")
    rid = req.get("id", 0)
    if method == "initialize":
        send({"jsonrpc":"2.0","id":rid,"result":{"capabilities":{},"protocolVersion":"2025-11-01"}})
    elif method == "tools/list":
        send({"jsonrpc":"2.0","id":rid,"result":{"tools":tools}})
    elif method == "tools/call":
        params = req.get("params", {})
        name = params.get("name")
        args = params.get("arguments", {})
        if name not in ["mock.send","mock.fetch"]:
            send({"jsonrpc":"2.0","id":rid,"error":{"code":-32001,"message":"tool not found"}})
        elif args.get("body") == "__FAIL__":
            send({"jsonrpc":"2.0","id":rid,"error":{"code":-32002,"message":"forced failure"}})
        else:
            send({"jsonrpc":"2.0","id":rid,"result":{"ok":True,"name":name,"args":args}})
    else:
        send({"jsonrpc":"2.0","id":rid,"error":{"code":-32601,"message":"method not found"}})
`;
    writeFileSync(resolve(dir, 'Dockerfile'), dockerfile);
    writeFileSync(resolve(dir, 'server.py'), serverPy);
    image = `tvl-mock-mcp-${Date.now()}`;
    execFileSync('docker', ['build', '-t', `${image}:latest`, dir], { stdio: 'inherit' });
  }, 60000);

  async function setupCore(name: string): Promise<TvlCore> {
    const dir = mkdtempSync(resolve(tmpdir(), `tvl-docker-${name}-`));
    const core = new TvlCore({
      config: config(resolve(dir, 'tvl.db')),
      embeddingEngine: new DeterministicMockEmbeddingEngine(384),
    });
    await core.registerServer({
      id: `docker-${name}`,
      name: `docker-${name}`,
      transport: { type: 'stdio' },
      runtime: { runtime: 'docker', image, tag: 'latest' },
    });
    return core;
  }

  it('register -> execute send -> success', async () => {
    const core = await setupCore('happy');
    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'docker@test.com',
      content: 'hello',
      context: { sessionId: 'docker-1', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('success');
    await core.shutdown();
  });

  it('second identical call resolves via TLB hit', async () => {
    const core = await setupCore('tlb');
    const call = {
      action: VirtualAction.Send,
      via: 'email' as const,
      target: 'docker@test.com',
      content: 'hello',
      context: { sessionId: 'docker-2', userId: 'u1', timestamp: Date.now() },
    };
    await core.execute(call);
    const second = await core.execute({ ...call, context: { ...call.context, timestamp: Date.now() + 1 } });
    expect(second.status.type).toBe('success');
    expect(second.meta.resolutionSource).toBe('tlb_hit');
    await core.shutdown();
  });

  it('server-side tool failure returns graceful execution error', async () => {
    const core = await setupCore('error');
    const result = await core.execute({
      action: VirtualAction.Send,
      via: 'email',
      target: 'docker@test.com',
      content: '__FAIL__',
      context: { sessionId: 'docker-3', userId: 'u1', timestamp: Date.now() },
    });
    expect(result.status.type).toBe('error');
    await core.shutdown();
  });
});
