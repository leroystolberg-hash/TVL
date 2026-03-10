import type { ChildProcess } from 'node:child_process';

import type { RuntimeConfig } from '../types.js';

export interface ManagedProcess {
  pid: number;
  process: ChildProcess;
  runtime: string;
  startedAt: number;
  restartCount: number;
  serverId: string;
}

export interface RuntimeSpawner {
  canHandle(config: RuntimeConfig): boolean;
  spawn(config: RuntimeConfig, serverId: string): Promise<ManagedProcess>;
  healthCheck(proc: ManagedProcess): Promise<'healthy' | 'degraded' | 'dead'>;
  shutdown(proc: ManagedProcess): Promise<void>;
}

export class ProcessError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ProcessError';
    this.context = context;
  }
}

export class ProcessManager {
  private readonly spawners: RuntimeSpawner[];
  private readonly managed = new Map<string, ManagedProcess>();

  constructor(spawners: RuntimeSpawner[]) {
    this.spawners = spawners;
  }

  async start(serverId: string, runtime: RuntimeConfig): Promise<ManagedProcess> {
    const existing = this.managed.get(serverId);
    if (existing) return existing;
    const spawner = this.spawners.find((candidate) => candidate.canHandle(runtime));
    if (!spawner) throw new ProcessError('no_runtime_spawner', { runtime });
    const process = await spawner.spawn(runtime, serverId);
    this.managed.set(serverId, process);
    return process;
  }

  async stop(serverId: string): Promise<void> {
    const proc = this.managed.get(serverId);
    if (!proc) return;
    const spawner = this.spawners.find((candidate) => candidate.canHandle({ runtime: proc.runtime } as RuntimeConfig));
    if (!spawner) throw new ProcessError('spawner_not_found_for_shutdown', { serverId, runtime: proc.runtime });
    await spawner.shutdown(proc);
    this.managed.delete(serverId);
  }

  get(serverId: string): ManagedProcess | null {
    return this.managed.get(serverId) ?? null;
  }

  list(): ManagedProcess[] {
    return [...this.managed.values()];
  }

  async health(serverId: string): Promise<'healthy' | 'degraded' | 'dead'> {
    const proc = this.managed.get(serverId);
    if (!proc) return 'dead';
    const spawner = this.spawners.find((candidate) => candidate.canHandle({ runtime: proc.runtime } as RuntimeConfig));
    if (!spawner) return 'dead';
    return spawner.healthCheck(proc);
  }

  async shutdownAll(): Promise<void> {
    for (const serverId of [...this.managed.keys()]) {
      await this.stop(serverId);
    }
  }
}

