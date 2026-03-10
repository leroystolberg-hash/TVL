export type CircuitState = 'closed' | 'open' | 'half_open';

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private readonly threshold: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private failures: number[] = [];
  private openedAt = 0;

  constructor(opts?: { threshold?: number; windowMs?: number; cooldownMs?: number }) {
    this.threshold = opts?.threshold ?? 5;
    this.windowMs = opts?.windowMs ?? 60_000;
    this.cooldownMs = opts?.cooldownMs ?? 30_000;
  }

  currentState(): CircuitState {
    if (this.state === 'open' && Date.now() - this.openedAt >= this.cooldownMs) {
      this.state = 'half_open';
    }
    return this.state;
  }

  canExecute(): boolean {
    return this.currentState() !== 'open';
  }

  recordSuccess(): void {
    const state = this.currentState();
    if (state === 'half_open') {
      this.state = 'closed';
      this.failures = [];
      this.openedAt = 0;
      return;
    }
    this.failures = this.failures.filter((ts) => Date.now() - ts <= this.windowMs);
  }

  recordFailure(): void {
    const now = Date.now();
    const state = this.currentState();
    if (state === 'half_open') {
      this.state = 'open';
      this.openedAt = now;
      this.failures = [now];
      return;
    }
    this.failures.push(now);
    this.failures = this.failures.filter((ts) => now - ts <= this.windowMs);
    if (this.failures.length >= this.threshold) {
      this.state = 'open';
      this.openedAt = now;
    }
  }
}

