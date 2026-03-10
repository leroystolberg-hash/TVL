import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { ApiKeyManager } from '../../src/auth/apikey.js';
import { AuthGraph } from '../../src/auth/graph.js';
import { buildAuthScoreMap } from '../../src/auth/routing.js';
import type { RegisteredTool } from '../../src/types.js';
import { VirtualAction } from '../../src/vti/actions.js';

function db(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE credentials (
      id TEXT PRIMARY KEY, provider TEXT, auth_type TEXT, scopes TEXT,
      token_encrypted BLOB, expires_at TEXT, refresh_token_encrypted BLOB, status TEXT
    );
  `);
  return db;
}

function tool(id: string, provider = 'weather'): RegisteredTool {
  return {
    id,
    name: id,
    description: '',
    inputSchema: {},
    serverId: 'srv',
    mappedActions: [VirtualAction.Fetch],
    mappedChannels: ['api'],
    paramTemplate: {},
    requiredAuth: [{ provider, authType: 'apikey', scopes: [] }],
    avgLatencyMs: 0,
    successRate: 1,
    callCount: 0,
  };
}

describe('Auth routing helpers', () => {
  it('upserts API keys through manager', () => {
    const graph = new AuthGraph(db(), 'passphrase');
    const manager = new ApiKeyManager(graph);
    manager.upsertApiKey({ id: 'k1', provider: 'weather', apiKey: 'secret', scopes: ['read'] });
    const credential = graph.getCredential('k1');
    expect(credential?.provider).toBe('weather');
    expect(credential?.authType).toBe('apikey');
    expect(credential?.token).toBe('secret');
  });

  it('builds score map per tool', () => {
    const graph = new AuthGraph(db(), 'passphrase');
    const manager = new ApiKeyManager(graph);
    manager.upsertApiKey({ id: 'k1', provider: 'weather', apiKey: 'secret' });
    const map = buildAuthScoreMap(graph, [tool('ok'), tool('missing', 'other-provider')]);
    expect(map.get('ok')).toBe(1);
    expect(map.get('missing')).toBe(0);
  });
});
