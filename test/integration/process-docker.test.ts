import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { DockerRuntimeSpawner } from '../../src/process/runtime-docker.js';
import { StdioMcpClient } from '../../src/transport/mcp-client.js';

function dockerInfoOk(): boolean {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const dockerIt = dockerInfoOk() ? it : it.skip;

describe('Docker MCP process integration', () => {
  dockerIt('docker run -> tools/list -> tools/call', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-docker-mcp-'));
    const dockerConfig = mkdtempSync(resolve(tmpdir(), 'tvl-docker-config-'));
    writeFileSync(resolve(dockerConfig, 'config.json'), '{}');
    process.env.DOCKER_CONFIG = dockerConfig;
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
        send({"jsonrpc":"2.0","id":rid,"result":{"tools":[{"name":"mock.send","description":"send email","inputSchema":{"type":"object","properties":{"to":{"type":"string"},"body":{"type":"string"}},"required":["to","body"]}}]}})
    elif method == "tools/call":
        send({"jsonrpc":"2.0","id":rid,"result":{"ok":True}})
    else:
        send({"jsonrpc":"2.0","id":rid,"error":{"code":-32601,"message":"method not found"}})
`;
    writeFileSync(resolve(dir, 'Dockerfile'), dockerfile);
    writeFileSync(resolve(dir, 'server.py'), serverPy);
    const image = `tvl-mock-mcp-${Date.now()}`;
    execFileSync('docker', ['build', '-t', `${image}:latest`, dir], { stdio: 'inherit' });

    const spawner = new DockerRuntimeSpawner();
    const managed = await spawner.spawn({ runtime: 'docker', image, tag: 'latest' }, 'docker-mock');
    const client = new StdioMcpClient(managed.process as never);
    await client.initialize();
    const tools = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    const result = await client.callTool('mock.send', { to: 'x', body: 'y' });
    expect(result).toBeDefined();
    await spawner.shutdown(managed);
  }, 60000);
});
