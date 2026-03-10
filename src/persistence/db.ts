import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import Database from 'better-sqlite3';

export class StorageError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'StorageError';
    this.context = context;
  }
}

export function openDatabase(path: string): Database.Database {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  try {
    db.loadExtension('vec0');
  } catch {
    try {
      db.loadExtension('libvec0');
    } catch {
      // sqlite-vec can be unavailable in local test machines; vector features degrade gracefully.
    }
  }
  return db;
}

