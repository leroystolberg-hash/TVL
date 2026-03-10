import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';

import type Database from 'better-sqlite3';

import type { AuthType, RegisteredTool } from '../types.js';

export interface Credential {
  id: string;
  provider: string;
  authType: AuthType;
  scopes: string[];
  tokenEncrypted: Buffer;
  expiresAt?: number;
  refreshTokenEncrypted?: Buffer;
  status: 'valid' | 'expired' | 'revoked' | 'refresh_failed';
}

export interface PlainCredentialInput {
  id: string;
  provider: string;
  authType: AuthType;
  scopes: string[];
  token: string;
  refreshToken?: string;
  expiresAt?: number;
  status?: Credential['status'];
}

export class AuthError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'AuthError';
    this.context = context;
  }
}

function createKey(passphrase: string): Buffer {
  return scryptSync(passphrase, 'tvl-auth-salt-v1', 32);
}

function seal(plaintext: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

function open(ciphertext: Buffer, key: Buffer): string {
  const iv = ciphertext.subarray(0, 12);
  const tag = ciphertext.subarray(12, 28);
  const payload = ciphertext.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(payload), decipher.final()]);
  return decrypted.toString('utf8');
}

function machineFallbackSecret(): string {
  return createHash('sha256').update(`${process.platform}:${process.arch}:${process.version}`).digest('hex');
}

export class AuthGraph {
  private db: Database.Database;
  private key: Buffer;

  constructor(db: Database.Database, passphrase?: string) {
    this.db = db;
    const source = passphrase ?? process.env.TVL_ENCRYPTION_PASSPHRASE ?? machineFallbackSecret();
    this.key = createKey(source);
  }

  upsertCredential(input: PlainCredentialInput): void {
    const tokenEncrypted = seal(input.token, this.key);
    const refreshTokenEncrypted = input.refreshToken ? seal(input.refreshToken, this.key) : undefined;
    this.db
      .prepare(
        `
      INSERT INTO credentials (id, provider, auth_type, scopes, token_encrypted, expires_at, refresh_token_encrypted, status)
      VALUES (@id, @provider, @auth_type, @scopes, @token_encrypted, @expires_at, @refresh_token_encrypted, @status)
      ON CONFLICT(id) DO UPDATE SET
        provider=excluded.provider,
        auth_type=excluded.auth_type,
        scopes=excluded.scopes,
        token_encrypted=excluded.token_encrypted,
        expires_at=excluded.expires_at,
        refresh_token_encrypted=excluded.refresh_token_encrypted,
        status=excluded.status
    `,
      )
      .run({
        id: input.id,
        provider: input.provider,
        auth_type: input.authType,
        scopes: JSON.stringify(input.scopes),
        token_encrypted: tokenEncrypted,
        expires_at: input.expiresAt ? new Date(input.expiresAt).toISOString() : null,
        refresh_token_encrypted: refreshTokenEncrypted ?? null,
        status: input.status ?? 'valid',
      });
  }

  getCredential(id: string): (Credential & { token: string; refreshToken?: string }) | null {
    const row = this.db
      .prepare(
        `
      SELECT id, provider, auth_type, scopes, token_encrypted, expires_at, refresh_token_encrypted, status
      FROM credentials WHERE id = ?
    `,
      )
      .get(id) as
      | {
          id: string;
          provider: string;
          auth_type: AuthType;
          scopes: string;
          token_encrypted: Buffer;
          expires_at: string | null;
          refresh_token_encrypted: Buffer | null;
          status: Credential['status'];
        }
      | undefined;
    if (!row) return null;
    const token = open(row.token_encrypted, this.key);
    const refreshToken = row.refresh_token_encrypted ? open(row.refresh_token_encrypted, this.key) : undefined;
    return {
      id: row.id,
      provider: row.provider,
      authType: row.auth_type,
      scopes: JSON.parse(row.scopes) as string[],
      tokenEncrypted: row.token_encrypted,
      expiresAt: row.expires_at ? Date.parse(row.expires_at) : undefined,
      refreshTokenEncrypted: row.refresh_token_encrypted ?? undefined,
      status: row.status,
      token,
      refreshToken,
    };
  }

  listCredentials(): Credential[] {
    const rows = this.db
      .prepare(
        `
      SELECT id, provider, auth_type, scopes, token_encrypted, expires_at, refresh_token_encrypted, status
      FROM credentials
    `,
      )
      .all() as Array<{
      id: string;
      provider: string;
      auth_type: AuthType;
      scopes: string;
      token_encrypted: Buffer;
      expires_at: string | null;
      refresh_token_encrypted: Buffer | null;
      status: Credential['status'];
    }>;
    return rows.map((row) => ({
      id: row.id,
      provider: row.provider,
      authType: row.auth_type,
      scopes: JSON.parse(row.scopes) as string[],
      tokenEncrypted: row.token_encrypted,
      expiresAt: row.expires_at ? Date.parse(row.expires_at) : undefined,
      refreshTokenEncrypted: row.refresh_token_encrypted ?? undefined,
      status: row.status,
    }));
  }

  authScoreForTool(tool: RegisteredTool): number {
    if (tool.requiredAuth.length === 0) return 1;
    for (const requirement of tool.requiredAuth) {
      const credential = this.listCredentials().find(
        (item) => item.provider === requirement.provider && item.authType === requirement.authType,
      );
      if (!credential) return 0;
      if (credential.status === 'revoked' || credential.status === 'refresh_failed') return 0;
      if (credential.expiresAt && credential.expiresAt <= Date.now()) return 0;
    }
    return 1;
  }

  updateCredentialStatus(id: string, status: Credential['status'], expiresAt?: number): void {
    this.db
      .prepare('UPDATE credentials SET status=@status, expires_at=@expires_at WHERE id=@id')
      .run({
        id,
        status,
        expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
      });
  }
}

