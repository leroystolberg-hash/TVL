export type MetricLabels = Record<string, string>;

export interface MetricSample {
  name: string;
  labels: MetricLabels;
  value: number;
}

export interface HistogramSummary {
  count: number;
  sum: number;
  min: number;
  max: number;
  p50: number;
  p95: number;
  p99: number;
}

export interface HistogramSample {
  name: string;
  labels: MetricLabels;
  summary: HistogramSummary;
}

function normalizeLabels(labels: MetricLabels | undefined): MetricLabels {
  if (!labels) return {};
  const sortedKeys = Object.keys(labels).sort();
  const normalized: MetricLabels = {};
  for (const key of sortedKeys) {
    normalized[key] = String(labels[key]);
  }
  return normalized;
}

function keyFor(name: string, labels: MetricLabels): string {
  const entries = Object.entries(labels);
  if (entries.length === 0) return name;
  const suffix = entries.map(([k, v]) => `${k}=${v}`).join(',');
  return `${name}|${suffix}`;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarize(values: number[]): HistogramSummary {
  if (values.length === 0) {
    return { count: 0, sum: 0, min: 0, max: 0, p50: 0, p95: 0, p99: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, current) => acc + current, 0);
  return {
    count: sorted.length,
    sum,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
  };
}

export class MetricsRegistry {
  private readonly counters = new Map<string, number>();
  private readonly gauges = new Map<string, number>();
  private readonly histograms = new Map<string, number[]>();
  private readonly series = new Map<string, { name: string; labels: MetricLabels }>();

  private registerSeries(name: string, labels: MetricLabels): string {
    const key = keyFor(name, labels);
    if (!this.series.has(key)) {
      this.series.set(key, { name, labels });
    }
    return key;
  }

  incCounter(name: string, value = 1, labels?: MetricLabels): void {
    const normalizedLabels = normalizeLabels(labels);
    const key = this.registerSeries(name, normalizedLabels);
    this.counters.set(key, (this.counters.get(key) ?? 0) + value);
  }

  recordHistogram(name: string, value: number, labels?: MetricLabels): void {
    const normalizedLabels = normalizeLabels(labels);
    const key = this.registerSeries(name, normalizedLabels);
    const bucket = this.histograms.get(key) ?? [];
    bucket.push(value);
    this.histograms.set(key, bucket);
  }

  setGauge(name: string, value: number, labels?: MetricLabels): void {
    const normalizedLabels = normalizeLabels(labels);
    const key = this.registerSeries(name, normalizedLabels);
    this.gauges.set(key, value);
  }

  getCounter(name: string, labels?: MetricLabels): number {
    if (labels) {
      const key = keyFor(name, normalizeLabels(labels));
      return this.counters.get(key) ?? 0;
    }
    let total = 0;
    for (const [key, value] of this.counters.entries()) {
      const meta = this.series.get(key);
      if (meta?.name === name) total += value;
    }
    return total;
  }

  getHistogram(name: string, labels?: MetricLabels): HistogramSummary {
    if (labels) {
      const key = keyFor(name, normalizeLabels(labels));
      return summarize(this.histograms.get(key) ?? []);
    }
    const values: number[] = [];
    for (const [key, entries] of this.histograms.entries()) {
      const meta = this.series.get(key);
      if (meta?.name !== name) continue;
      values.push(...entries);
    }
    return summarize(values);
  }

  getCounters(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [key, value] of this.counters.entries()) {
      out[key] = value;
    }
    return out;
  }

  snapshot(): {
    counters: MetricSample[];
    gauges: MetricSample[];
    histograms: HistogramSample[];
  } {
    const counters: MetricSample[] = [];
    const gauges: MetricSample[] = [];
    const histograms: HistogramSample[] = [];

    for (const [key, value] of this.counters.entries()) {
      const meta = this.series.get(key);
      if (!meta) continue;
      counters.push({ name: meta.name, labels: meta.labels, value });
    }
    for (const [key, value] of this.gauges.entries()) {
      const meta = this.series.get(key);
      if (!meta) continue;
      gauges.push({ name: meta.name, labels: meta.labels, value });
    }
    for (const [key, values] of this.histograms.entries()) {
      const meta = this.series.get(key);
      if (!meta) continue;
      histograms.push({
        name: meta.name,
        labels: meta.labels,
        summary: summarize(values),
      });
    }

    return { counters, gauges, histograms };
  }
}
