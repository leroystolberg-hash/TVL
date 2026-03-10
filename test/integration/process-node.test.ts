import { describe, expect, it } from 'vitest';

import { NodeRuntimeSpawner } from '../../src/process/runtime-node.js';
import { StdioMcpClient } from '../../src/transport/mcp-client.js';
import { NODE_MOCK_SERVER_SOURCE } from '../fixtures/mock-mcp-server.js';

describe('Node MCP process integration', () => {
  it('spawn -> tools/list -> tools/call', async () => {
    const spawner = new NodeRuntimeSpawner();
    const managed = await spawner.spawn(
      { runtime: 'node', command: 'node', args: ['-e', NODE_MOCK_SERVER_SOURCE] },
      'node-mock',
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

