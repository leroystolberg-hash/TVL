import { existsSync, readFileSync } from 'node:fs';

import type { ManagedProcess } from './manager.js';

export interface HealthProbeResult {
  alive: boolean;
  memoryMb?: number;
  status: 'healthy' | 'degraded' | 'dead';
}

function readMemoryMbLinux(pid: number): number | undefined {
  const statusPath = `/proc/${pid}/status`;
  if (!existsSync(statusPath)) return undefined;
  const text = readFileSync(statusPath, 'utf8');
  const line = text
    .split('\n')
    .find((entry) => entry.startsWith('VmRSS:'))
    ?.trim();
  if (!line) return undefined;
  const match = line.match(/VmRSS:\s+(\d+)\s+kB/);
  if (!match) return undefined;
  return Number.parseInt(match[1], 10) / 1024;
}

export async function probeProcessHealth(
  proc: ManagedProcess,
  opts?: { memoryLimitMb?: number; ping?: () => Promise<boolean> },
): Promise<HealthProbeResult> {
  const alive = !proc.process.killed && proc.process.exitCode === null;
  if (!alive) return { alive: false, status: 'dead' };
  const pingOk = opts?.ping ? await opts.ping().catch(() => false) : true;
  if (process.platform !== 'linux') {
    return { alive: true, status: pingOk ? 'healthy' : 'degraded' };
  }
  const memoryMb = readMemoryMbLinux(proc.pid);
  if (memoryMb === undefined) return { alive: true, status: pingOk ? 'healthy' : 'degraded' };
  if (opts?.memoryLimitMb && memoryMb > opts.memoryLimitMb * 1.5) {
    return { alive: true, memoryMb, status: 'dead' };
  }
  if ((opts?.memoryLimitMb && memoryMb > opts.memoryLimitMb) || !pingOk) {
    return { alive: true, memoryMb, status: 'degraded' };
  }
  return { alive: true, memoryMb, status: 'healthy' };
}

