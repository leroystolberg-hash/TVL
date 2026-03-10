import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { PythonRuntimeSpawner } from '../../src/process/runtime-python.js';
import { StdioMcpClient } from '../../src/transport/mcp-client.js';

describe('Python MCP process integration', () => {
  it('spawn -> tools/list -> tools/call', async () => {
    const spawner = new PythonRuntimeSpawner();
    const script = resolve(process.cwd(), 'test/fixtures/mock-mcp-server.py');
    const managed = await spawner.spawn(
      { runtime: 'python', command: 'python3', args: [script] },
      'python-mock',
    );
    const client = new StdioMcpClient(managed.process as never);
    await client.initialize();
    const tools = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    const result = await client.callTool('mock.send', { to: 'a', body: 'b' });
    expect(result).toBeDefined();
    await spawner.shutdown(managed);
  });
});

