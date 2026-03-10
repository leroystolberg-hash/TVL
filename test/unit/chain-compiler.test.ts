import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { buildChainId } from '../../src/compiler/chain.js';
import { classifyConfidence, decayConfidence } from '../../src/compiler/confidence.js';
import { detectPatterns } from '../../src/compiler/pattern.js';
import { ChainStorage } from '../../src/compiler/storage.js';
import { VirtualAction } from '../../src/vti/actions.js';

describe('Chain compiler', () => {
  it('detects repeated patterns and compiles ids', () => {
    const now = Date.now();
    const entries = Array.from({ length: 10 }).flatMap((_, idx) => [
      { sessionId: 's1', action: VirtualAction.Fetch, timestamp: now + idx * 1000, success: true },
      { sessionId: 's1', action: VirtualAction.Transform, timestamp: now + idx * 1000 + 10, success: true },
    ]);
    const patterns = detectPatterns(entries, 10);
    expect(patterns.length).toBeGreaterThan(0);
    expect(buildChainId(patterns[0].sequence)).toContain('chain:');
  });

  it('applies confidence decay and classifications', () => {
    const c1 = decayConfidence(1, 0.01, 10);
    expect(c1).toBeLessThan(1);
    expect(classifyConfidence(0.8, 0.7, 0.3)).toBe('active');
    expect(classifyConfidence(0.6, 0.7, 0.3)).toBe('deactivated');
    expect(classifyConfidence(0.2, 0.7, 0.3)).toBe('delete');
  });

  it('persists chains and invalidates', () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE chains (
        id TEXT PRIMARY KEY, name TEXT, trigger_embedding BLOB, trigger_examples TEXT, steps TEXT, data_flow TEXT,
        execution_count INTEGER, success_count INTEGER, confidence REAL, compiled_at TEXT, last_executed TEXT, active INTEGER
      );
    `);
    const storage = new ChainStorage(db);
    storage.upsert({
      id: 'chain:a:b',
      triggerEmbedding: new Float32Array(384),
      triggerExamples: ['a b'],
      steps: [{ order: 0, action: VirtualAction.Fetch, paramBindings: {} }],
      dataFlow: [],
      executionCount: 10,
      successCount: 10,
      confidence: 1,
      avgTotalLatencyMs: 0,
      compiledAt: Date.now(),
      lastExecuted: Date.now(),
    });
    expect(storage.listActive()).toHaveLength(1);
    storage.deactivate('chain:a:b');
    expect(storage.listActive()).toHaveLength(0);
  });
});

