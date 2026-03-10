import { createServer } from 'node:http';

import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { AuthGraph } from '../../src/auth/graph.js';
import { OAuthClient } from '../../src/auth/oauth.js';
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

describe('Auth', () => {
  it('encrypts/decrypts credentials', () => {
    const graph = new AuthGraph(db(), 'passphrase');
    graph.upsertCredential({
      id: 'cred1',
      provider: 'gmail',
      authType: 'oauth2',
      scopes: ['mail.send'],
      token: 'secret-token',
      refreshToken: 'refresh-token',
    });
    const credential = graph.getCredential('cred1');
    expect(credential?.token).toBe('secret-token');
    expect(credential?.refreshToken).toBe('refresh-token');
    expect(credential?.tokenEncrypted.equals(Buffer.from('secret-token'))).toBe(false);
  });

  it('auth scoring prefers valid credentials', () => {
    const graph = new AuthGraph(db(), 'passphrase');
    graph.upsertCredential({
      id: 'cred1',
      provider: 'gmail',
      authType: 'oauth2',
      scopes: [],
      token: 'secret-token',
    });
    const score = graph.authScoreForTool({
      id: 'tool1',
      name: 'send',
      description: '',
      inputSchema: {},
      serverId: 's1',
      mappedActions: [VirtualAction.Send],
      mappedChannels: ['email'],
      paramTemplate: {},
      requiredAuth: [{ provider: 'gmail', authType: 'oauth2', scopes: [] }],
      avgLatencyMs: 0,
      successRate: 1,
      callCount: 0,
    });
    expect(score).toBe(1);
  });

  it('refreshes oauth token', async () => {
    const server = createServer((req, res) => {
      void req;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ access_token: 'new-token', refresh_token: 'new-refresh', expires_in: 3600 }));
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('addr');
    const client = new OAuthClient();
    const out = await client.refresh({
      tokenEndpoint: `http://127.0.0.1:${address.port}`,
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: 'refresh',
    });
    server.close();
    expect(out.accessToken).toBe('new-token');
  });
});

