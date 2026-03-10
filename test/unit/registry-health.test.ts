import { describe, expect, it } from 'vitest';

import { healthToStatus, recomputeServerHealth } from '../../src/registry/health.js';
import type { RegisteredServer } from '../../src/types.js';

const baseServer: RegisteredServer = {
  id: 'srv1',
  name: 'srv1',
  description: '',
  transport: { type: 'stdio' },
  runtime: { runtime: 'remote' },
  status: { type: 'healthy' },
  registeredAt: Date.now(),
  lastSeen: Date.now(),
  healthScore: 1,
  tools: [],
};

describe('Registry health', () => {
  it('maps score thresholds to statuses', () => {
    expect(healthToStatus(0.9).type).toBe('healthy');
    expect(healthToStatus(0.5).type).toBe('degraded');
    expect(healthToStatus(0.1).type).toBe('dead');
  });

  it('recomputes average health and keeps empty sample result unchanged', () => {
    const unchanged = recomputeServerHealth(baseServer, []);
    expect(unchanged).toBe(baseServer);

    const updated = recomputeServerHealth(baseServer, [0.2, 0.4, 0.6]);
    expect(updated.healthScore).toBeCloseTo(0.4, 6);
    expect(updated.status.type).toBe('degraded');
    expect(updated.lastSeen).toBeGreaterThanOrEqual(baseServer.lastSeen);
  });
});
