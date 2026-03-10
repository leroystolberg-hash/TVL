import type { ToolTLB } from '../tlb/cache.js';
import type { RegisterServerInput, RegisteredServer, RegisteredTool } from '../types.js';
import { type ToolRegistry } from './store.js';

export interface HotPlugProcessController {
  startServer(server: RegisteredServer): Promise<void>;
  stopServer(serverId: string): Promise<void>;
}

export class HotPlugService {
  private registry: ToolRegistry;
  private processController: HotPlugProcessController;
  private tlb: ToolTLB;

  constructor(registry: ToolRegistry, processController: HotPlugProcessController, tlb: ToolTLB) {
    this.registry = registry;
    this.processController = processController;
    this.tlb = tlb;
  }

  async addServer(server: RegisterServerInput, tools: RegisteredTool[]): Promise<RegisteredServer> {
    const now = Date.now();
    const registered: RegisteredServer = {
      id: server.id,
      name: server.name,
      description: server.description ?? '',
      transport: server.transport,
      runtime: server.runtime,
      status: { type: 'starting' },
      registeredAt: now,
      lastSeen: now,
      healthScore: 1,
      tools,
    };
    this.registry.upsertServer(registered);
    this.registry.upsertTools(tools);
    await this.processController.startServer(registered);
    this.registry.markServerStatus(server.id, { type: 'healthy' });
    return { ...registered, status: { type: 'healthy' } };
  }

  async removeServer(serverId: string): Promise<void> {
    await this.processController.stopServer(serverId);
    this.tlb.invalidateByServer(serverId);
    this.registry.removeServer(serverId);
  }
}

