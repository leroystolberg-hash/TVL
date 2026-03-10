import { describe, expect, it } from 'vitest';

import { CircuitBreaker } from '../../src/transport/circuit-breaker.js';

describe('Circuit breaker', () => {
  it('transitions closed -> open -> half-open -> closed', async () => {
    const breaker = new CircuitBreaker({ threshold: 2, windowMs: 60_000, cooldownMs: 50 });
    expect(breaker.currentState()).toBe('closed');
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.currentState()).toBe('open');
    expect(breaker.canExecute()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(breaker.currentState()).toBe('half_open');
    breaker.recordSuccess();
    expect(breaker.currentState()).toBe('closed');
  });

  it('half-open failure re-opens breaker', async () => {
    const breaker = new CircuitBreaker({ threshold: 1, windowMs: 60_000, cooldownMs: 20 });
    breaker.recordFailure();
    expect(breaker.currentState()).toBe('open');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(breaker.currentState()).toBe('half_open');
    breaker.recordFailure();
    expect(breaker.currentState()).toBe('open');
  });
});

