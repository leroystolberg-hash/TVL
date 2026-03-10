import { createServer } from 'node:http';

import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { AuthGraph } from '../../src/auth/graph.js';
import { OAuthClient } from '../../src/auth/oauth.js';

describe('Auth integration flow', () => {
  it('expired token -> refresh -> credential becomes valid', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE credentials (
        id TEXT PRIMARY KEY, provider TEXT, auth_type TEXT, scopes TEXT,
        token_encrypted BLOB, expires_at TEXT, refresh_token_encrypted BLOB, status TEXT
      );
    `);
    const graph = new AuthGraph(db, 'passphrase');
    graph.upsertCredential({
      id: 'cred',
      provider: 'gmail',
      authType: 'oauth2',
      scopes: [],
      token: 'expired-token',
      refreshToken: 'refresh',
      expiresAt: Date.now() - 1000,
      status: 'expired',
    });

    const server = createServer((req, res) => {
      void req;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ access_token: 'new-token', refresh_token: 'new-refresh', expires_in: 3600 }));
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('bad_address');
    const oauth = new OAuthClient();
    const refreshed = await oauth.refresh({
      tokenEndpoint: `http://127.0.0.1:${address.port}`,
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: 'refresh',
    });
    graph.upsertCredential({
      id: 'cred',
      provider: 'gmail',
      authType: 'oauth2',
      scopes: [],
      token: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      expiresAt: Date.now() + refreshed.expiresIn * 1000,
      status: 'valid',
    });
    const credential = graph.getCredential('cred');
    server.close();
    expect(credential?.token).toBe('new-token');
    expect(credential?.status).toBe('valid');
  });
});

