import { spawn } from 'node:child_process';
import which from 'which';

import type { ManagedProcess, RuntimeSpawner } from './manager.js';
import { terminateProcess } from './runtime-generic.js';
import type { RuntimeConfig } from '../types.js';

export class DotnetRuntimeSpawner implements RuntimeSpawner {
  canHandle(config: RuntimeConfig): boolean {
    return config.runtime === 'dotnet';
  }

  async spawn(config: RuntimeConfig, serverId: string): Promise<ManagedProcess> {
    if (config.runtime !== 'dotnet') throw new Error('invalid_runtime');
    which.sync('dotnet');
    const child = spawn('dotnet', config.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, DOTNET_NOLOGO: '1', ...(config.env ?? {}) },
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

