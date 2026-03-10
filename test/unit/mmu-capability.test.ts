import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { AuthGraph } from '../../src/auth/graph.js';
import { DeterministicMockEmbeddingEngine } from '../../src/embedding/engine.js';
import { matchCapability } from '../../src/mmu/capability.js';
import { ToolRegistry } from '../../src/registry/store.js';
import { VirtualAction } from '../../src/vti/actions.js';

function setupDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE servers (id TEXT PRIMARY KEY, name TEXT, description TEXT, transport_config TEXT, runtime_config TEXT, status TEXT, registered_at TEXT, last_seen TEXT, health_score REAL);
    CREATE TABLE tools (id TEXT PRIMARY KEY, server_id TEXT, name TEXT, description TEXT, input_schema TEXT, mapped_actions TEXT, mapped_channels TEXT, param_template TEXT, required_auth TEXT, avg_latency_ms REAL, success_rate REAL, call_count INTEGER);
    CREATE TABLE tool_embeddings (tool_id TEXT PRIMARY KEY, embedding BLOB);
    CREATE TABLE credentials (id TEXT PRIMARY KEY, provider TEXT, auth_type TEXT, scopes TEXT, token_encrypted BLOB, expires_at TEXT, refresh_token_encrypted BLOB, status TEXT);
  `);
  return db;
}

describe('MMU capability matching', () => {
  it('selects best matching tool with auth/health filters', async () => {
    const db = setupDb();
    const registry = new ToolRegistry(db);
    registry.upsertServer({
      id: 's1',
      name: 'mail',
      description: '',
      transport: { type: 'stdio' },
      runtime: { runtime: 'remote' },
      status: { type: 'healthy' },
      registeredAt: Date.now(),
      lastSeen: Date.now(),
      healthScore: 1,
      tools: [],
    });
    registry.upsertTools([
      {
        id: 's1.gmail.send',
        name: 'gmail.send',
        description: 'send email message',
        inputSchema: { type: 'object' },
        serverId: 's1',
        mappedActions: [VirtualAction.Send],
        mappedChannels: ['email'],
        paramTemplate: {},
        requiredAuth: [],
        avgLatencyMs: 10,
        successRate: 1,
        callCount: 0,
      },
    ]);
    const auth = new AuthGraph(db, 'test');
    const match = await matchCapability({
      call: { action: VirtualAction.Send, via: 'email', content: 'hello' },
      registry,
      embeddingEngine: new DeterministicMockEmbeddingEngine(),
      authGraph: auth,
      minScore: 0.1,
    });
    expect(match.tool.id).toBe('s1.gmail.send');
    expect(match.candidatesEvaluated).toBeGreaterThan(0);
  });

  it('escalates when no match', async () => {
    const db = setupDb();
    const registry = new ToolRegistry(db);
    const auth = new AuthGraph(db, 'test');
    await expect(
      matchCapability({
        call: { action: VirtualAction.Send, content: 'x' },
        registry,
        embeddingEngine: new DeterministicMockEmbeddingEngine(),
        authGraph: auth,
        minScore: 0.9,
      }),
    ).rejects.toThrow('no_tools_registered');
  });
});
