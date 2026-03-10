import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { expandHome, loadConfig } from '../../src/config/loader.js';

describe('Config loader', () => {
  it('loads defaults when file is missing', () => {
    const config = loadConfig(resolve(tmpdir(), `missing-${Date.now()}.toml`));
    expect(config.tlb.capacity).toBe(512);
    expect(config.mmu.embeddingDimension).toBe(384);
    expect(config.core.dbPath.includes('~')).toBe(false);
  });

  it('loads TOML config and maps fields', () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'tvl-config-'));
    const path = resolve(dir, 'config.toml');
    writeFileSync(
      path,
      `
[core]
log_level = "debug"
db_path = "~/custom/tvl.db"

[tlb]
capacity = 100
flush_interval_secs = 10
pin_threshold = 50
stale_threshold = 0.3

[process]
max_managed_processes = 20
health_check_interval_secs = 5
max_restart_count = 3
restart_backoff_ms = [10, 20]
`,
    );
    const config = loadConfig(path);
    expect(config.core.logLevel).toBe('debug');
    expect(config.tlb.capacity).toBe(100);
    expect(config.process.restartBackoffMs).toEqual([10, 20]);
    expect(config.core.dbPath.includes('custom/tvl.db')).toBe(true);
  });

  it('expands home prefix', () => {
    expect(expandHome('/tmp/x')).toBe('/tmp/x');
    expect(expandHome('~/x').includes('/x')).toBe(true);
  });
});
