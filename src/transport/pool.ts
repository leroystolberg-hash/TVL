import { CircuitBreaker } from './circuit-breaker.js';
import type { McpClientLike } from './mcp-client.js';

export class ConnectionPool {
  private readonly clients = new Map<string, McpClientLike>();
  private readonly breakers = new Map<string, CircuitBreaker>();

  getOrCreate(serverId: string, create: () => Promise<McpClientLike>): Promise<McpClientLike> {
    const existing = this.clients.get(serverId);
    if (existing) return Promise.resolve(existing);
    return create().then((client) => {
      this.clients.set(serverId, client);
      this.breakers.set(serverId, new CircuitBreaker());
      return client;
    });
  }

  breakerFor(serverId: string): CircuitBreaker {
    const existing = this.breakers.get(serverId);
    if (existing) return existing;
    const created = new CircuitBreaker();
    this.breakers.set(serverId, created);
    return created;
  }

  async remove(serverId: string): Promise<void> {
    const client = this.clients.get(serverId);
    if (client) await client.close();
    this.clients.delete(serverId);
    this.breakers.delete(serverId);
  }

  async closeAll(): Promise<void> {
    for (const client of this.clients.values()) {
      await client.close();
    }
    this.clients.clear();
    this.breakers.clear();
  }
}

