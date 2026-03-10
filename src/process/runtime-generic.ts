import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

import type { ManagedProcess, RuntimeSpawner } from './manager.js';
import type { RuntimeConfig } from '../types.js';

async function terminateProcess(proc: ManagedProcess): Promise<void> {
  if (proc.process.killed) return;
  proc.process.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      proc.process.kill('SIGKILL');
      resolve();
    }, 5000);
    proc.process.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export class GenericRuntimeSpawner implements RuntimeSpawner {
  canHandle(config: RuntimeConfig): boolean {
    return config.runtime === 'generic';
  }

  async spawn(config: RuntimeConfig, serverId: string): Promise<ManagedProcess> {
    if (config.runtime !== 'generic') throw new Error('invalid_runtime');
    if (!existsSync(config.path)) throw new Error(`generic runtime binary not found: ${config.path}`);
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

export { terminateProcess };

