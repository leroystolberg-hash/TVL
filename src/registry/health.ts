import type { RegisteredServer, ServerStatus } from '../types.js';

export function healthToStatus(score: number): ServerStatus {
  if (score > 0.8) return { type: 'healthy' };
  if (score >= 0.3) return { type: 'degraded', reason: 'health score below healthy threshold' };
  return { type: 'dead', reason: 'health score too low', since: Date.now() };
}

export function recomputeServerHealth(server: RegisteredServer, samples: number[]): RegisteredServer {
  if (samples.length === 0) return server;
  const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  return {
    ...server,
    healthScore: avg,
    status: healthToStatus(avg),
    lastSeen: Date.now(),
  };
}

