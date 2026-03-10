import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import which from 'which';

import type { ManagedProcess, RuntimeSpawner } from './manager.js';
import type { RuntimeConfig } from '../types.js';

const execFileAsync = promisify(execFile);

function dockerCheck(): void {
  which.sync('docker');
  execFileSync('docker', ['info'], { stdio: 'ignore' });
}

export class DockerRuntimeSpawner implements RuntimeSpawner {
  canHandle(config: RuntimeConfig): boolean {
    return config.runtime === 'docker';
  }

  async spawn(config: RuntimeConfig, serverId: string): Promise<ManagedProcess> {
    if (config.runtime !== 'docker') throw new Error('invalid_runtime');
    dockerCheck();
    const imageRef = `${config.image}:${config.tag}`;
    const imageExists =
      (() => {
        try {
          execFileSync('docker', ['image', 'inspect', imageRef], { stdio: 'ignore' });
          return true;
        } catch {
          return false;
        }
      })();
    if (!imageExists) {
      execFileSync('docker', ['pull', imageRef], { stdio: 'ignore' });
    }
    const name = `tvl-${serverId}`;
    const args = ['run', '--rm', '-i', '--name', name];
    for (const [key, value] of Object.entries(config.env ?? {})) {
      args.push('-e', `${key}=${value}`);
    }
    for (const mapping of config.ports ?? []) {
      args.push('-p', `${mapping.host}:${mapping.container}`);
    }
    for (const volume of config.volumes ?? []) {
      args.push('-v', `${volume.hostPath}:${volume.containerPath}${volume.readOnly ? ':ro' : ''}`);
    }
    args.push(imageRef);
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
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
    const name = `tvl-${proc.serverId}`;
    try {
      await execFileAsync('docker', ['stop', '-t', '10', name]);
    } catch {
      await execFileAsync('docker', ['kill', name]).catch(() => undefined);
    }
  }
}
