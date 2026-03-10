import type { MetricLabels, MetricsRegistry } from './metrics.js';

function sanitizeMetricName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_:]/g, '_');
}

function formatLabels(labels: MetricLabels): string {
  const entries = Object.entries(labels);
  if (entries.length === 0) return '';
  const encoded = entries.map(([key, value]) => `${key}="${value.replace(/"/g, '\\"')}"`).join(',');
  return `{${encoded}}`;
}

function pushHeader(lines: string[], name: string, type: 'counter' | 'gauge', help: string): void {
  lines.push(`# HELP ${name} ${help}`);
  lines.push(`# TYPE ${name} ${type}`);
}

export function exportMetricsJson(metrics: MetricsRegistry): string {
  return JSON.stringify(metrics.snapshot(), null, 2);
}

export function exportMetricsPrometheus(metrics: MetricsRegistry): string {
  const snapshot = metrics.snapshot();
  const lines: string[] = [];

  const counterNames = new Set(snapshot.counters.map((sample) => sanitizeMetricName(sample.name)));
  for (const name of counterNames) {
    pushHeader(lines, name, 'counter', `Total ${name}`);
    for (const sample of snapshot.counters.filter((entry) => sanitizeMetricName(entry.name) === name)) {
      lines.push(`${name}${formatLabels(sample.labels)} ${sample.value}`);
    }
  }

  const gaugeNames = new Set(snapshot.gauges.map((sample) => sanitizeMetricName(sample.name)));
  for (const name of gaugeNames) {
    pushHeader(lines, name, 'gauge', `Gauge ${name}`);
    for (const sample of snapshot.gauges.filter((entry) => sanitizeMetricName(entry.name) === name)) {
      lines.push(`${name}${formatLabels(sample.labels)} ${sample.value}`);
    }
  }

  const histogramNames = new Set(snapshot.histograms.map((sample) => sanitizeMetricName(sample.name)));
  for (const baseName of histogramNames) {
    const samples = snapshot.histograms.filter((entry) => sanitizeMetricName(entry.name) === baseName);
    const fields: Array<keyof (typeof samples)[number]['summary']> = [
      'count',
      'sum',
      'min',
      'max',
      'p50',
      'p95',
      'p99',
    ];
    for (const field of fields) {
      const metricName = `${baseName}_${field}`;
      pushHeader(lines, metricName, field === 'count' ? 'counter' : 'gauge', `${field} of ${baseName}`);
      for (const sample of samples) {
        lines.push(`${metricName}${formatLabels(sample.labels)} ${sample.summary[field]}`);
      }
    }
  }

  return lines.join('\n');
}
