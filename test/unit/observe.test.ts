import { describe, expect, it } from 'vitest';

import {
  createLogger,
  logAuthCheck,
  logMcpCall,
  logProcessRestart,
  logVtiCall,
} from '../../src/observe/events.js';
import { exportMetricsJson, exportMetricsPrometheus } from '../../src/observe/export.js';
import { MetricsRegistry } from '../../src/observe/metrics.js';

describe('Observability', () => {
  it('tracks labeled counters, gauges and histogram percentiles', () => {
    const metrics = new MetricsRegistry();
    metrics.incCounter('calls.total', 1, { action: 'send', status: 'success' });
    metrics.incCounter('calls.total', 2, { action: 'send', status: 'success' });
    metrics.setGauge('queue.depth', 7, { shard: 'a' });
    metrics.recordHistogram('latency.ms', 10, { action: 'send' });
    metrics.recordHistogram('latency.ms', 20, { action: 'send' });
    metrics.recordHistogram('latency.ms', 50, { action: 'send' });

    expect(metrics.getCounter('calls.total', { action: 'send', status: 'success' })).toBe(3);
    expect(metrics.getCounter('calls.total')).toBe(3);
    const summary = metrics.getHistogram('latency.ms', { action: 'send' });
    expect(summary.count).toBe(3);
    expect(summary.p50).toBe(20);
    expect(summary.p95).toBe(50);
    expect(summary.p99).toBe(50);
    const snapshot = metrics.snapshot();
    expect(snapshot.gauges[0]?.name).toBe('queue.depth');
    expect(snapshot.gauges[0]?.value).toBe(7);
  });

  it('exports JSON and Prometheus formats', () => {
    const metrics = new MetricsRegistry();
    metrics.incCounter('tvl.calls.total', 5, { action: 'send', status: 'success' });
    metrics.setGauge('queue-depth', 3);
    metrics.recordHistogram('latency/ms', 12);

    const json = exportMetricsJson(metrics);
    expect(json).toContain('"name": "tvl.calls.total"');

    const prom = exportMetricsPrometheus(metrics);
    expect(prom).toContain('# HELP tvl_calls_total');
    expect(prom).toContain('tvl_calls_total{action="send",status="success"} 5');
    expect(prom).toContain('queue_depth 3');
    expect(prom).toContain('latency_ms_count 1');
    expect(prom).toContain('latency_ms_p99 12');
  });

  it('creates logger and writes structured events', () => {
    const logger = createLogger('debug');
    expect(logger.level).toBe('debug');
    expect(() => {
      logVtiCall(logger, {
        action: 'send',
        tlb: 'hit',
        tool: 'mail.send',
        server: 'srv1',
        latencyMs: 4,
        status: 'success',
      });
      logMcpCall(logger, { server: 'srv1', tool: 'mail.send', status: 'success', latencyMs: 2 });
      logProcessRestart(logger, { server: 'srv1', reason: 'exited' });
      logAuthCheck(logger, { provider: 'gmail', result: 'valid', tool: 'mail.send' });
    }).not.toThrow();
  });
});
