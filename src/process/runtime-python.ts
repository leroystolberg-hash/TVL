import { execFileSync, spawn } from 'node:child_process';
import which from 'which';

import type { ManagedProcess, RuntimeSpawner } from './manager.js';
import { terminateProcess } from './runtime-generic.js';
import type { RuntimeConfig } from '../types.js';

function checkPythonVersion(command: string): void {
  const output = execFileSync(command, ['--version'], { encoding: 'utf8' }).trim();
  const match = output.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) throw new Error('unable_to_parse_python_version');
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  if (major < 3 || (major === 3 && minor < 10)) {
    throw new Error(`python_unsupported_version:${output}`);
  }
}

export class PythonRuntimeSpawner implements RuntimeSpawner {
  canHandle(config: RuntimeConfig): boolean {
    return config.runtime === 'python';
  }

  async spawn(config: RuntimeConfig, serverId: string): Promise<ManagedProcess> {
    if (config.runtime !== 'python') throw new Error('invalid_runtime');
    if (config.command === 'python3') which.sync('python3');
    checkPythonVersion(config.command);
    const child = spawn(config.command, config.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...(config.env ?? {}),
        PYTHONUNBUFFERED: '1',
      },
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

