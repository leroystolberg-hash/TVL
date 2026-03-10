import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { HotPlugService } from '../../src/registry/hot-plug.js';
import { indexToolSchemas } from '../../src/registry/indexer.js';
import { ToolRegistry } from '../../src/registry/store.js';
import { ToolTLB } from '../../src/tlb/cache.js';

function db(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE servers (id TEXT PRIMARY KEY, name TEXT, description TEXT, transport_config TEXT, runtime_config TEXT, status TEXT, registered_at TEXT, last_seen TEXT, health_score REAL);
    CREATE TABLE tools (id TEXT PRIMARY KEY, server_id TEXT, name TEXT, description TEXT, input_schema TEXT, mapped_actions TEXT, mapped_channels TEXT, param_template TEXT, required_auth TEXT, avg_latency_ms REAL, success_rate REAL, call_count INTEGER);
    CREATE TABLE tool_embeddings (tool_id TEXT PRIMARY KEY, embedding BLOB);
  `);
  return db;
}

describe('Registry', () => {
  it('register/unregister through hot plug', async () => {
    const database = db();
    const registry = new ToolRegistry(database);
    const tlb = new ToolTLB();
    const events: string[] = [];
    const hotPlug = new HotPlugService(
      registry,
      {
        async startServer() {
          events.push('start');
        },
        async stopServer() {
          events.push('stop');
        },
      },
      tlb,
    );
    const tools = await indexToolSchemas(
      'srv1',
      [{ name: 'gmail.send', description: 'send email message', inputSchema: { type: 'object', properties: {} } }],
      new DeterministicMockEmbeddingEngine(),
    );
    const server = await hotPlug.addServer(
      {
        id: 'srv1',
        name: 'srv1',
        transport: { type: 'stdio' },
        runtime: { runtime: 'remote' },
      },
      tools,
    );
    expect(server.status.type).toBe('healthy');
    expect(registry.listTools()).toHaveLength(1);
    await hotPlug.removeServer('srv1');
    expect(registry.listServers()).toHaveLength(0);
    const embeddingRows = database
      .prepare('SELECT COUNT(*) AS count FROM tool_embeddings')
      .get() as { count: number };
    expect(embeddingRows.count).toBe(0);
    expect(events).toEqual(['start', 'stop']);
  });

  it('generates templates for known fields', async () => {
    const indexed = await indexToolSchemas(
      'srv2',
      [
        {
          name: 'mailer',
          description: 'send email',
          inputSchema: {
            type: 'object',
            properties: { to: { type: 'string' }, body: { type: 'string' } },
          },
        },
      ],
      new DeterministicMockEmbeddingEngine(),
    );
    expect(indexed[0].paramTemplate.to).toBeDefined();
    expect(indexed[0].paramTemplate.body).toBeDefined();
  });
});
