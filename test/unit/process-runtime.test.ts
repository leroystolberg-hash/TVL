import { spawn, type ChildProcess } from 'node:child_process';

import which from 'which';
import { describe, expect, it } from 'vitest';

import {
  isProcessAlive,
  parseVmRssKb,
  probeProcessHealth,
  readProcessMemoryKb,
  updateHealthScoreEma,
} from '../../src/process/health-probe.js';
import { ProcessManager, ProcessError, type ManagedProcess, type RuntimeSpawner } from '../../src/process/manager.js';
import { DotnetRuntimeSpawner } from '../../src/process/runtime-dotnet.js';
import { GenericRuntimeSpawner } from '../../src/process/runtime-generic.js';
import type { RuntimeConfig } from '../../src/types.js';

function fakeProcess(partial: Partial<ChildProcess> = {}): ChildProcess {
  return {
    killed: false,
    exitCode: null,
    kill: () => true,
    once: () => fakeProcess(),
    ...partial,
  } as unknown as ChildProcess;
}

function fakeManaged(partial: Partial<ManagedProcess> = {}): ManagedProcess {
  return {
    pid: process.pid,
    process: fakeProcess(),
    runtime: 'generic',
    startedAt: Date.now(),
    restartCount: 0,
    serverId: 'srv',
    ...partial,
  };
}

describe('Process runtime and health', () => {
  it('returns dead status for finished process', async () => {
    const result = await probeProcessHealth(fakeManaged({ pid: -1, process: fakeProcess({ killed: true }) }));
    expect(result).toEqual({ alive: false, status: 'dead' });
  });

  it('uses graceful degradation on non-linux', async () => {
    const original = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      const healthy = await probeProcessHealth(fakeManaged(), { ping: async () => true });
      const degraded = await probeProcessHealth(fakeManaged(), { ping: async () => false });
      expect(healthy.status).toBe('healthy');
      expect(degraded.status).toBe('degraded');
    } finally {
      Object.defineProperty(process, 'platform', { value: original });
    }
  });

  it('checks linux process with ping and memory thresholds', async () => {
    const child = spawn('sleep', ['2'], { stdio: ['ignore', 'ignore', 'ignore'] });
    const managed = fakeManaged({
      pid: child.pid ?? -1,
      process: child as unknown as ChildProcess,
      runtime: 'generic',
      serverId: 'health',
    });
    try {
      const healthy = await probeProcessHealth(managed, { memoryLimitMb: 1024, ping: async () => true });
      expect(['healthy', 'degraded']).toContain(healthy.status);
      const memoryLimited = await probeProcessHealth(managed, {
        memoryLimitMb: 0.0001,
        ping: async () => true,
      });
      if (memoryLimited.memoryMb !== undefined) {
        expect(memoryLimited.status).toBe('dead');
      }
      const degraded = await probeProcessHealth(managed, { memoryLimitMb: 1024, ping: async () => false });
      expect(degraded.status).toBe('degraded');
    } finally {
      child.kill('SIGKILL');
    }
  });

  it('parses VmRSS and reads mocked /proc memory data', () => {
    expect(parseVmRssKb('VmRSS:\t12345 kB\n')).toBe(12345);
    expect(
      readProcessMemoryKb(42, {
        platform: 'linux',
        exists: () => true,
        readText: () => 'Name:\ttest\nVmRSS:\t2048 kB\n',
      }),
    ).toBe(2048);
    expect(readProcessMemoryKb(42, { platform: 'win32' })).toBeNull();
  });

  it('checks process liveness using kill(pid, 0)', async () => {
    const child = spawn('sleep', ['60'], { stdio: ['ignore', 'ignore', 'ignore'] });
    try {
      expect(isProcessAlive(child.pid ?? -1)).toBe(true);
    } finally {
      child.kill('SIGKILL');
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(isProcessAlive(child.pid ?? -1)).toBe(false);
  });

  it('updates health score with EMA', () => {
    const improved = updateHealthScoreEma(0.5, true, 0.1);
    const degraded = updateHealthScoreEma(0.5, false, 0.1);
    expect(improved).toBeCloseTo(0.55, 6);
    expect(degraded).toBeCloseTo(0.45, 6);
  });

  it('covers generic spawner success and failures', async () => {
    const spawner = new GenericRuntimeSpawner();
    expect(spawner.canHandle({ runtime: 'generic', path: '/bin/cat' })).toBe(true);
    expect(spawner.canHandle({ runtime: 'remote' })).toBe(false);
    await expect(spawner.spawn({ runtime: 'node', command: 'node', args: [] } as RuntimeConfig, 'bad')).rejects.toThrow(
      'invalid_runtime',
    );
    await expect(spawner.spawn({ runtime: 'generic', path: '/tmp/missing-binary' }, 'bad')).rejects.toThrow(
      'generic runtime binary not found',
    );

    const managed = await spawner.spawn({ runtime: 'generic', path: '/bin/cat', args: [] }, 'ok');
    expect(await spawner.healthCheck(managed)).toBe('healthy');
    await spawner.shutdown(managed);
  });

  it('covers dotnet spawner guards and optional spawn', async () => {
    const spawner = new DotnetRuntimeSpawner();
    expect(spawner.canHandle({ runtime: 'dotnet', command: 'dotnet', args: [] })).toBe(true);
    expect(spawner.canHandle({ runtime: 'remote' })).toBe(false);
    await expect(spawner.spawn({ runtime: 'generic', path: '/bin/cat' } as RuntimeConfig, 'bad')).rejects.toThrow(
      'invalid_runtime',
    );

    const dotnetPath = which.sync('dotnet', { nothrow: true });
    if (dotnetPath) {
      const managed = await spawner.spawn({ runtime: 'dotnet', command: 'dotnet', args: ['--version'] }, 'dotnet');
      expect(managed.runtime).toBe('dotnet');
    }

    await expect(
      spawner.shutdown(fakeManaged({ runtime: 'dotnet', process: fakeProcess({ killed: true }) })),
    ).resolves.toBeUndefined();
  });
});

describe('ProcessManager', () => {
  it('throws when runtime spawner is not available', async () => {
    const manager = new ProcessManager([]);
    await expect(manager.start('s1', { runtime: 'remote' })).rejects.toBeInstanceOf(ProcessError);
  });

  it('starts, caches, reports health and stops managed process', async () => {
    const shutdownCalls: string[] = [];
    const runtime: RuntimeConfig = { runtime: 'generic', path: '/bin/cat' };
    const proc = fakeManaged({ runtime: 'generic', serverId: 's1' });
    const spawner: RuntimeSpawner = {
      canHandle(config) {
        return config.runtime === 'generic';
      },
      async spawn() {
        return proc;
      },
      async healthCheck() {
        return 'healthy';
      },
      async shutdown(p) {
        shutdownCalls.push(p.serverId);
      },
    };
    const manager = new ProcessManager([spawner]);
    const first = await manager.start('s1', runtime);
    const second = await manager.start('s1', runtime);
    expect(first).toBe(second);
    expect(manager.get('s1')?.serverId).toBe('s1');
    expect(await manager.health('s1')).toBe('healthy');
    expect(await manager.health('missing')).toBe('dead');
    await manager.stop('missing');
    await manager.stop('s1');
    expect(shutdownCalls).toEqual(['s1']);
  });

  it('handles missing shutdown spawner and shutdownAll', async () => {
    const runtime: RuntimeConfig = { runtime: 'generic', path: '/bin/cat' };
    const proc = fakeManaged({ runtime: 'generic', serverId: 's2' });
    const generic: RuntimeSpawner = {
      canHandle(config) {
        return config.runtime === 'generic';
      },
      async spawn() {
        return proc;
      },
      async healthCheck() {
        return 'healthy';
      },
      async shutdown() {
        return;
      },
    };
    const manager = new ProcessManager([generic]);
    await manager.start('s2', runtime);
    const managed = manager.get('s2');
    if (!managed) throw new Error('managed process missing');
    managed.runtime = 'node';
    await expect(manager.stop('s2')).rejects.toBeInstanceOf(ProcessError);
    managed.runtime = 'generic';
    await manager.shutdownAll();
    expect(manager.list()).toHaveLength(0);
  });
});
