import { existsSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { GoRuntimeSpawner } from '../../src/process/runtime-go.js';
import { RustRuntimeSpawner } from '../../src/process/runtime-rust.js';
import { StdioMcpClient } from '../../src/transport/mcp-client.js';

function hasCmd(cmd: string): boolean {
  try {
    execFileSync('bash', ['-lc', `command -v ${cmd}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('Rust/Go MCP process integration', () => {
  it('spawns rust fixture when rustc is available', async () => {
    if (!hasCmd('rustc')) {
      return;
    }
    const outDir = mkdtempSync(resolve(tmpdir(), 'tvl-rust-'));
    const source = resolve(process.cwd(), 'test/fixtures/mock-mcp-server.rs');
    const bin = resolve(outDir, 'mock-rust-server');
    execFileSync('rustc', [source, '-O', '-o', bin], { stdio: 'inherit' });
    expect(existsSync(bin)).toBe(true);
    const spawner = new RustRuntimeSpawner();
    const managed = await spawner.spawn({ runtime: 'rust', path: bin }, 'rust-mock');
    const client = new StdioMcpClient(managed.process as never);
    await client.initialize();
    const tools = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    await spawner.shutdown(managed);
  });

  it('spawns go fixture when go is available', async () => {
    if (!hasCmd('go')) {
      return;
    }
    const outDir = mkdtempSync(resolve(tmpdir(), 'tvl-go-'));
    const source = resolve(process.cwd(), 'test/fixtures/mock-mcp-server.go');
    const bin = resolve(outDir, 'mock-go-server');
    execFileSync('go', ['build', '-o', bin, source], { stdio: 'inherit' });
    expect(existsSync(bin)).toBe(true);
    const spawner = new GoRuntimeSpawner();
    const managed = await spawner.spawn({ runtime: 'go', path: bin }, 'go-mock');
    const client = new StdioMcpClient(managed.process as never);
    await client.initialize();
    const tools = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    await spawner.shutdown(managed);
  });
});

