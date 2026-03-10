import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

import type { ManagedProcess, RuntimeSpawner } from './manager.js';
import { terminateProcess } from './runtime-generic.js';
import type { RuntimeConfig } from '../types.js';

export class RustRuntimeSpawner implements RuntimeSpawner {
  canHandle(config: RuntimeConfig): boolean {
    return config.runtime === 'rust';
  }

  async spawn(config: RuntimeConfig, serverId: string): Promise<ManagedProcess> {
    if (config.runtime !== 'rust') throw new Error('invalid_runtime');
    if (!existsSync(config.path)) throw new Error(`rust_binary_not_found:${config.path}`);
    const child = spawn(config.path, config.args ?? [], { stdio: ['pipe', 'pipe', 'pipe'] });
    return {
      pid: child.pid ?? -1,
      process: child,
      runtime: config.runtime,
      startedAt: Date.now(),
      restartCount: 0,
      serverId,
    };
  }

  async healthCheck(proc: ManagedProcess): Promise<'healthy' | 'degraded' | 'dead'> {
    if (proc.process.killed || proc.process.exitCode !== null) return 'dead';
    return 'healthy';
  }

  async shutdown(proc: ManagedProcess): Promise<void> {
    await terminateProcess(proc);
  }
}

