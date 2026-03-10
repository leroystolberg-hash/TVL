import type { MetricsRegistry } from './metrics.js';

export function exportMetricsJson(metrics: MetricsRegistry): string {
  return JSON.stringify(metrics.snapshot(), null, 2);
}

export function exportMetricsPrometheus(metrics: MetricsRegistry): string {
  const snapshot = metrics.snapshot();
  const lines: string[] = [];
  for (const [name, value] of Object.entries(snapshot.counters)) {
    lines.push(`${sanitizeMetricName(name)} ${value}`);
  }
  for (const [name, value] of Object.entries(snapshot.gauges)) {
    lines.push(`${sanitizeMetricName(name)} ${value}`);
  }
  for (const [name, value] of Object.entries(snapshot.histograms)) {
    const metricName = sanitizeMetricName(name);
    lines.push(`${metricName}_count ${value.count}`);
    lines.push(`${metricName}_sum ${value.sum}`);
    lines.push(`${metricName}_min ${value.min}`);
    lines.push(`${metricName}_max ${value.max}`);
    lines.push(`${metricName}_avg ${value.avg}`);
  }
  return lines.join('\n');
}

function sanitizeMetricName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_:]/g, '_');
}

