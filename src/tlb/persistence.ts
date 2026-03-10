import type Database from 'better-sqlite3';

import { type TlbEntry, type TlbKey, tlbKeyHash } from './entry.js';

export class TlbPersistence {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  save(entries: TlbEntry[]): void {
    const insert = this.db.prepare(`
      INSERT INTO tlb_entries (key_hash, key_json, entry_json, hit_count, last_used)
      VALUES (@key_hash, @key_json, @entry_json, @hit_count, @last_used)
      ON CONFLICT(key_hash) DO UPDATE SET
        key_json=excluded.key_json,
        entry_json=excluded.entry_json,
        hit_count=excluded.hit_count,
        last_used=excluded.last_used
    `);
    const tx = this.db.transaction((rows: TlbEntry[]) => {
      for (const entry of rows) {
        insert.run({
          key_hash: tlbKeyHash(entry.key),
          key_json: JSON.stringify(entry.key),
          entry_json: JSON.stringify(entry),
          hit_count: entry.hitCount,
          last_used: new Date(entry.lastUsed).toISOString(),
        });
      }
    });
    tx(entries);
  }

  load(days = 30): TlbEntry[] {
    const rows = this.db
      .prepare(
        `
      SELECT entry_json
      FROM tlb_entries
      WHERE datetime(last_used) > datetime('now', ?)
      ORDER BY hit_count DESC
    `,
      )
      .all(`-${days} days`) as Array<{ entry_json: string }>;
    return rows.map((row) => JSON.parse(row.entry_json) as TlbEntry);
  }

  removeByServer(serverId: string): number {
    const rows = this.load();
    const keys = rows.filter((entry) => entry.serverId === serverId).map((entry) => entry.key);
    if (keys.length === 0) return 0;
    const del = this.db.prepare('DELETE FROM tlb_entries WHERE key_hash = ?');
    const tx = this.db.transaction((input: TlbKey[]) => {
      for (const key of input) del.run(tlbKeyHash(key));
    });
    tx(keys);
    return keys.length;
  }
}

