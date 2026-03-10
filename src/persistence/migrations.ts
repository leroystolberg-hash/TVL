import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type Database from 'better-sqlite3';

export function runMigrations(db: Database.Database, schemaPath?: string): void {
  const sqlPath = schemaPath ?? resolve(process.cwd(), 'src/persistence/schema.sql');
  const sql = readFileSync(sqlPath, 'utf8');
  try {
    db.exec(sql);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes('no such module: vec0')) throw error;
    const fallback = sql.replace(
      /CREATE VIRTUAL TABLE IF NOT EXISTS tool_embeddings USING vec0\([\s\S]*?\);/m,
      `CREATE TABLE IF NOT EXISTS tool_embeddings (
    tool_id TEXT PRIMARY KEY,
    embedding BLOB
);`,
    );
    db.exec(fallback);
  }
  db.prepare('INSERT OR IGNORE INTO schema_version (version) VALUES (?)').run(1);
}
