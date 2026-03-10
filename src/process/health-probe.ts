import { existsSync, readFileSync } from 'node:fs';

import type { ManagedProcess } from './manager.js';

export interface HealthProbeResult {
  alive: boolean;
  memoryMb?: number;
  status: 'healthy' | 'degraded' | 'dead';
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function parseVmRssKb(statusText: string): number | null {
  const line = statusText
    .split('\n')
    .find((entry) => entry.startsWith('VmRSS:'))
    ?.trim();
  if (!line) return null;
  const match = line.match(/VmRSS:\s+(\d+)\s+kB/);
  if (!match) return null;
  return Number.parseInt(match[1], 10);
}

export function readProcessMemoryKb(
  pid: number,
  opts?: {
    platform?: NodeJS.Platform;
    exists?: (path: string) => boolean;
    readText?: (path: string) => string;
  },
): number | null {
  const platform = opts?.platform ?? process.platform;
  if (platform !== 'linux') return null;
  const statusPath = `/proc/${pid}/status`;
  const exists = opts?.exists ?? existsSync;
  if (!exists(statusPath)) return null;
  const readText = opts?.readText ?? ((path: string) => readFileSync(path, 'utf8'));
  const text = readText(statusPath);
  return parseVmRssKb(text);
}

export function updateHealthScoreEma(current: number, success: boolean, alpha = 0.1): number {
  return (1 - alpha) * current + alpha * (success ? 1 : 0);
}

export async function probeProcessHealth(
  proc: ManagedProcess,
  opts?: { memoryLimitMb?: number; ping?: () => Promise<boolean> },
): Promise<HealthProbeResult> {
  const alive = isProcessAlive(proc.pid);
  if (!alive) return { alive: false, status: 'dead' };
  const pingOk = opts?.ping ? await opts.ping().catch(() => false) : true;
  const memoryKb = readProcessMemoryKb(proc.pid);
  if (memoryKb === null) {
    return { alive: true, status: pingOk ? 'healthy' : 'degraded' };
  }
  const memoryMb = memoryKb / 1024;
  if (opts?.memoryLimitMb && memoryMb > opts.memoryLimitMb * 1.5) {
    return { alive: true, memoryMb, status: 'dead' };
  }
  if ((opts?.memoryLimitMb && memoryMb > opts.memoryLimitMb) || !pingOk) {
    return { alive: true, memoryMb, status: 'degraded' };
  }
  return { alive: true, memoryMb, status: 'healthy' };
}
