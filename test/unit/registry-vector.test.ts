import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { ToolRegistry } from '../../src/registry/store.js';
import type { RegisteredTool } from '../../src/types.js';
import { VirtualAction } from '../../src/vti/actions.js';

function tryLoadVec(db: Database.Database): boolean {
  try {
    db.loadExtension('vec0');
    return true;
  } catch {
    try {
      db.loadExtension('libvec0');
      return true;
    } catch {
      return false;
    }
  }
}

function setupVecDb(): Database.Database | null {
  const db = new Database(':memory:');
  if (!tryLoadVec(db)) {
    db.close();
    return null;
  }
  db.exec(`
    CREATE TABLE servers (id TEXT PRIMARY KEY, name TEXT, description TEXT, transport_config TEXT, runtime_config TEXT, status TEXT, registered_at TEXT, last_seen TEXT, health_score REAL);
    CREATE TABLE tools (id TEXT PRIMARY KEY, server_id TEXT, name TEXT, description TEXT, input_schema TEXT, mapped_actions TEXT, mapped_channels TEXT, param_template TEXT, required_auth TEXT, avg_latency_ms REAL, success_rate REAL, call_count INTEGER);
    CREATE VIRTUAL TABLE tool_embeddings USING vec0(tool_id TEXT PRIMARY KEY, embedding FLOAT[384]);
  `);
  return db;
}

const vecSupported = (() => {
  const db = new Database(':memory:');
  const ok = tryLoadVec(db);
  db.close();
  return ok;
})();

function embedding(head: number): Float32Array {
  const vector = new Float32Array(384);
  vector[0] = head;
  return vector;
}

function tool(id: string, embed: Float32Array): RegisteredTool {
  return {
    id,
    serverId: 'srv1',
    name: id,
    description: id,
    inputSchema: { type: 'object' },
    mappedActions: [VirtualAction.Send],
    mappedChannels: ['email'],
    paramTemplate: {},
    descriptionEmbedding: embed,
    requiredAuth: [],
    avgLatencyMs: 10,
    successRate: 1,
    callCount: 0,
  };
}

describe('Registry vector search', () => {
  (vecSupported ? it : it.skip)('stores embeddings and returns candidates sorted by distance', () => {
    const db = setupVecDb();
    if (!db) throw new Error('vec_not_available');
    const registry = new ToolRegistry(db);
    registry.upsertServer({
      id: 'srv1',
      name: 'srv1',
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
      tool('t1', embedding(1.0)),
      tool('t2', embedding(0.8)),
      tool('t3', embedding(-1.0)),
    ]);

    const matches = registry.findSemanticToolMatches(embedding(1.0), 3);
    expect(matches.map((row) => row.toolId)).toEqual(['t1', 't2', 't3']);
    expect(matches[0]?.distance ?? Number.POSITIVE_INFINITY).toBeLessThan(
      matches[1]?.distance ?? Number.POSITIVE_INFINITY,
    );
    expect(matches[1]?.distance ?? Number.POSITIVE_INFINITY).toBeLessThan(
      matches[2]?.distance ?? Number.POSITIVE_INFINITY,
    );
    db.close();
  });

  (vecSupported ? it : it.skip)('deletes embedding row when tool is unregistered', () => {
    const db = setupVecDb();
    if (!db) throw new Error('vec_not_available');
    const registry = new ToolRegistry(db);
    registry.upsertServer({
      id: 'srv1',
      name: 'srv1',
      description: '',
      transport: { type: 'stdio' },
      runtime: { runtime: 'remote' },
      status: { type: 'healthy' },
      registeredAt: Date.now(),
      lastSeen: Date.now(),
      healthScore: 1,
      tools: [],
    });
    registry.upsertTool(tool('t-remove', embedding(0.5)));
    expect(registry.findSemanticToolMatches(embedding(0.5), 5).some((m) => m.toolId === 't-remove')).toBe(true);
    registry.removeTool('t-remove');
    expect(registry.findSemanticToolMatches(embedding(0.5), 5).some((m) => m.toolId === 't-remove')).toBe(false);
    db.close();
  });
});
