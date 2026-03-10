import { spawn } from 'node:child_process';
import which from 'which';

import type { ManagedProcess, RuntimeSpawner } from './manager.js';
import { terminateProcess } from './runtime-generic.js';
import type { RuntimeConfig } from '../types.js';

export class NodeRuntimeSpawner implements RuntimeSpawner {
  canHandle(config: RuntimeConfig): boolean {
    return config.runtime === 'node';
  }

  async spawn(config: RuntimeConfig, serverId: string): Promise<ManagedProcess> {
    if (config.runtime !== 'node') throw new Error('invalid_runtime');
    const command = config.command;
    which.sync(command);
    const args = command === 'npx' ? ['-y', ...config.args] : config.args;
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(config.env ?? {}) },
    });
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

