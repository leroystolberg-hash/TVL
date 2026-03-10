import { describe, expect, it } from 'vitest';

import { createLogger, logVtiCall } from '../../src/observe/events.js';
import { exportMetricsJson, exportMetricsPrometheus } from '../../src/observe/export.js';
import { MetricsRegistry } from '../../src/observe/metrics.js';

describe('Observability', () => {
  it('tracks counters, gauges and histograms', () => {
    const metrics = new MetricsRegistry();
    metrics.incCounter('calls.total');
    metrics.incCounter('calls.total', 2);
    metrics.setGauge('queue.depth', 7);
    metrics.observe('latency.ms', 10);
    metrics.observe('latency.ms', 20);

    expect(metrics.getCounter('calls.total')).toBe(3);
    const snapshot = metrics.snapshot();
    expect(snapshot.gauges['queue.depth']).toBe(7);
    expect(snapshot.histograms['latency.ms'].count).toBe(2);
    expect(snapshot.histograms['latency.ms'].avg).toBe(15);
  });

  it('exports JSON and Prometheus formats', () => {
    const metrics = new MetricsRegistry();
    metrics.incCounter('tvl.calls.total', 5);
    metrics.setGauge('queue-depth', 3);
    metrics.observe('latency/ms', 12);

    const json = exportMetricsJson(metrics);
    expect(json).toContain('"tvl.calls.total"');

    const prom = exportMetricsPrometheus(metrics);
    expect(prom).toContain('tvl_calls_total 5');
    expect(prom).toContain('queue_depth 3');
    expect(prom).toContain('latency_ms_count 1');
    expect(prom).toContain('latency_ms_avg 12');
  });

  it('creates logger and writes structured VTI event', () => {
    const logger = createLogger('debug');
    expect(logger.level).toBe('debug');
    expect(() =>
      logVtiCall(logger, {
        action: 'send',
        tlb: 'hit',
        tool: 'mail.send',
        server: 'srv1',
        latencyMs: 4,
        status: 'success',
      }),
    ).not.toThrow();
  });
});
