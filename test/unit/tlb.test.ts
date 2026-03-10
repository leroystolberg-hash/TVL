import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { ToolTLB } from '../../src/tlb/cache.js';
import { type TlbEntry } from '../../src/tlb/entry.js';
import { TlbPersistence } from '../../src/tlb/persistence.js';
import { VirtualAction } from '../../src/vti/actions.js';

function entry(seed: Partial<TlbEntry> = {}): TlbEntry {
  return {
    key: { action: VirtualAction.Send, channel: 'email' },
    toolId: 'mock.send',
    serverId: 'server-1',
    paramTemplate: {},
    hitCount: 0,
    missCount: 0,
    lastUsed: Date.now(),
    createdAt: Date.now(),
    avgLatencyMs: 1,
    successRate: 1,
    ...seed,
  };
}

describe('ToolTLB', () => {
  it('insert/lookup works', () => {
    const tlb = new ToolTLB({ capacity: 4 });
    tlb.insert(entry());
    const result = tlb.lookup({ action: VirtualAction.Send, channel: 'email' });
    expect(result?.toolId).toBe('mock.send');
  });

  it('evicts by LRU weight and keeps pinned entries', () => {
    const tlb = new ToolTLB({ capacity: 2, pinThreshold: 1 });
    tlb.insert(entry({ key: { action: VirtualAction.Send }, hitCount: 5 }));
    tlb.insert(entry({ key: { action: VirtualAction.Fetch } }));
    tlb.insert(entry({ key: { action: VirtualAction.Store } }));
    expect(tlb.size()).toBe(2);
    expect(tlb.lookup({ action: VirtualAction.Send })?.toolId).toBe('mock.send');
  });

  it('invalidates by server and stale entries', () => {
    const tlb = new ToolTLB();
    tlb.insert(entry({ serverId: 's1', successRate: 0.4, hitCount: 11 }));
    expect(tlb.lookup({ action: VirtualAction.Send, channel: 'email' })).toBeNull();
    tlb.insert(entry({ key: { action: VirtualAction.Fetch }, serverId: 's2' }));
    tlb.insert(entry({ key: { action: VirtualAction.Store }, serverId: 's2' }));
    expect(tlb.invalidateByServer('s2')).toBe(2);
  });

  it('persists and reloads entries', () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE tlb_entries (
        key_hash TEXT PRIMARY KEY,
        key_json TEXT NOT NULL,
        entry_json TEXT NOT NULL,
        hit_count INTEGER DEFAULT 0,
        last_used TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    const persistence = new TlbPersistence(db);
    const rows = [entry(), entry({ key: { action: VirtualAction.Fetch } })];
    persistence.save(rows);
    const loaded = persistence.load(365);
    expect(loaded).toHaveLength(2);
  });
});

