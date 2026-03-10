export interface CoreConfig {
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  dbPath: string;
}

export interface TlbConfig {
  capacity: number;
  flushIntervalSecs: number;
  pinThreshold: number;
  staleThreshold: number;
}

export interface MmuConfig {
  embeddingModelPath: string;
  embeddingDimension: number;
  maxCandidates: number;
  minMatchScore: number;
  llmEndpoint: string;
  llmModel: string;
  llmMaxTokens: number;
  llmTimeoutMs: number;
}

export interface RegistryConfig {
  schemaCheckIntervalSecs: number;
  embeddingBatchSize: number;
}

export interface ProcessConfig {
  maxManagedProcesses: number;
  healthCheckIntervalSecs: number;
  maxRestartCount: number;
  restartBackoffMs: number[];
}

export interface TransportLayerConfig {
  connectionTimeoutMs: number;
  requestTimeoutMs: number;
  idleTimeoutMs: number;
  circuitBreakerThreshold: number;
  circuitBreakerCooldownMs: number;
}

export interface AuthConfig {
  encryptionKeySource: 'keyring' | 'env' | 'machine';
  tokenRefreshThresholdSecs: number;
  encryptionPassphraseEnv: string;
}

export interface CompilerConfig {
  minExecutionsToCompile: number;
  confidenceDecayAlpha: number;
  deactivationThreshold: number;
  deletionThreshold: number;
  patternCheckInterval: number;
  patternCheckIntervalSecs: number;
}

export interface TvlConfig {
  core: CoreConfig;
  tlb: TlbConfig;
  mmu: MmuConfig;
  registry: RegistryConfig;
  process: ProcessConfig;
  transport: TransportLayerConfig;
  auth: AuthConfig;
  compiler: CompilerConfig;
}

