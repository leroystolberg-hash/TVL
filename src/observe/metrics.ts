type HistogramSeries = { count: number; sum: number; min: number; max: number };

export class MetricsRegistry {
  private counters = new Map<string, number>();
  private gauges = new Map<string, number>();
  private histograms = new Map<string, HistogramSeries>();

  incCounter(name: string, value = 1): void {
    this.counters.set(name, (this.counters.get(name) ?? 0) + value);
  }

  setGauge(name: string, value: number): void {
    this.gauges.set(name, value);
  }

  observe(name: string, value: number): void {
    const current = this.histograms.get(name);
    if (!current) {
      this.histograms.set(name, { count: 1, sum: value, min: value, max: value });
      return;
    }
    current.count += 1;
    current.sum += value;
    current.min = Math.min(current.min, value);
    current.max = Math.max(current.max, value);
  }

  getCounter(name: string): number {
    return this.counters.get(name) ?? 0;
  }

  snapshot(): {
    counters: Record<string, number>;
    gauges: Record<string, number>;
    histograms: Record<string, HistogramSeries & { avg: number }>;
  } {
    const counters = Object.fromEntries(this.counters.entries());
    const gauges = Object.fromEntries(this.gauges.entries());
    const histograms = Object.fromEntries(
      [...this.histograms.entries()].map(([key, value]) => [
        key,
        { ...value, avg: value.count === 0 ? 0 : value.sum / value.count },
      ]),
    );
    return { counters, gauges, histograms };
  }
}

