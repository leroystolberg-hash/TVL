import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parse as parseToml } from 'toml';

import type { TvlConfig } from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function parseString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function parseScalarArray(
  value: unknown,
  fallback: Array<string | number>,
): Array<string | number> {
  if (!Array.isArray(value)) return fallback;
  return value.filter(
    (item): item is string | number =>
      typeof item === 'string' || typeof item === 'number',
  );
}

function withDefaults(input: unknown): TvlConfig {
  const root = isRecord(input) ? input : {};
  const core = isRecord(root.core) ? root.core : {};
  const tlb = isRecord(root.tlb) ? root.tlb : {};
  const mmu = isRecord(root.mmu) ? root.mmu : {};
  const registry = isRecord(root.registry) ? root.registry : {};
  const process = isRecord(root.process) ? root.process : {};
  const transport = isRecord(root.transport) ? root.transport : {};
  const auth = isRecord(root.auth) ? root.auth : {};
  const compiler = isRecord(root.compiler) ? root.compiler : {};
  return {
    core: {
      logLevel:
        parseString(core.log_level, 'info') as TvlConfig['core']['logLevel'],
      dbPath: parseString(core.db_path, '~/.local/share/tvl/tvl.db'),
    },
    tlb: {
      capacity: parseNumber(tlb.capacity, 512),
      flushIntervalSecs: parseNumber(tlb.flush_interval_secs, 60),
      pinThreshold: parseNumber(tlb.pin_threshold, 100),
      staleThreshold: parseNumber(tlb.stale_threshold, 0.5),
    },
    mmu: {
      embeddingModelPath: parseString(
        mmu.embedding_model_path,
        '~/.local/share/tvl/models/all-MiniLM-L6-v2.onnx',
      ),
      embeddingDimension: parseNumber(mmu.embedding_dimension, 384),
      maxCandidates: parseNumber(mmu.max_candidates, 20),
      minMatchScore: parseNumber(mmu.min_match_score, 0.5),
      llmEndpoint: parseString(mmu.llm_endpoint, 'http://localhost:8080'),
      llmModel: parseString(mmu.llm_model, 'qwen2.5-1.5b'),
      llmMaxTokens: parseNumber(mmu.llm_max_tokens, 200),
      llmTimeoutMs: parseNumber(mmu.llm_timeout_ms, 5000),
    },
    registry: {
      schemaCheckIntervalSecs: parseNumber(registry.schema_check_interval_secs, 300),
      embeddingBatchSize: parseNumber(registry.embedding_batch_size, 32),
    },
    process: {
      maxManagedProcesses: parseNumber(process.max_managed_processes, 50),
      healthCheckIntervalSecs: parseNumber(process.health_check_interval_secs, 30),
      maxRestartCount: parseNumber(process.max_restart_count, 5),
      restartBackoffMs: parseScalarArray(
        process.restart_backoff_ms,
        ['100', '500', '2000', '10000', '30000'],
      ).map((item) =>
        typeof item === 'number' ? item : Number.parseInt(item, 10),
      ),
    },
    transport: {
      connectionTimeoutMs: parseNumber(transport.connection_timeout_ms, 5000),
      requestTimeoutMs: parseNumber(transport.request_timeout_ms, 30000),
      idleTimeoutMs: parseNumber(transport.idle_timeout_ms, 300000),
      circuitBreakerThreshold: parseNumber(transport.circuit_breaker_threshold, 5),
      circuitBreakerCooldownMs: parseNumber(transport.circuit_breaker_cooldown_ms, 30000),
    },
    auth: {
      encryptionKeySource:
        parseString(auth.encryption_key_source, 'keyring') as TvlConfig['auth']['encryptionKeySource'],
      tokenRefreshThresholdSecs: parseNumber(auth.token_refresh_threshold_secs, 300),
      encryptionPassphraseEnv: parseString(auth.encryption_passphrase_env, 'TVL_ENCRYPTION_PASSPHRASE'),
    },
    compiler: {
      minExecutionsToCompile: parseNumber(compiler.min_executions_to_compile, 10),
      confidenceDecayAlpha: parseNumber(compiler.confidence_decay_alpha, 0.01),
      deactivationThreshold: parseNumber(compiler.deactivation_threshold, 0.7),
      deletionThreshold: parseNumber(compiler.deletion_threshold, 0.3),
      patternCheckInterval: parseNumber(compiler.pattern_check_interval, 100),
      patternCheckIntervalSecs: parseNumber(compiler.pattern_check_interval_secs, 3600),
    },
  };
}

export function expandHome(filePath: string): string {
  if (!filePath.startsWith('~/')) return filePath;
  return resolve(homedir(), filePath.slice(2));
}

export function defaultConfigPath(): string {
  return resolve(homedir(), '.config/tvl/config.toml');
}

export function loadConfig(configPath = defaultConfigPath()): TvlConfig {
  const parsed = existsSync(configPath)
    ? (() => {
        const raw = readFileSync(configPath, 'utf8');
        return configPath.endsWith('.json') ? JSON.parse(raw) : parseToml(raw);
      })()
    : {};
  const merged = withDefaults(parsed);
  merged.core.dbPath = expandHome(merged.core.dbPath);
  merged.mmu.embeddingModelPath = expandHome(merged.mmu.embeddingModelPath);
  return merged;
}
