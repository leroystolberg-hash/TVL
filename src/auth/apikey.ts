import type { AuthGraph, PlainCredentialInput } from './graph.js';

export class ApiKeyManager {
  private authGraph: AuthGraph;

  constructor(authGraph: AuthGraph) {
    this.authGraph = authGraph;
  }

  upsertApiKey(input: { id: string; provider: string; apiKey: string; scopes?: string[] }): void {
    const payload: PlainCredentialInput = {
      id: input.id,
      provider: input.provider,
      authType: 'apikey',
      scopes: input.scopes ?? [],
      token: input.apiKey,
      status: 'valid',
    };
    this.authGraph.upsertCredential(payload);
  }
}

