import { resolve } from 'node:path';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

import type { Logger } from 'pino';

import { AuthGraph } from './auth/graph.js';
import { createEmbeddingEngine, type EmbeddingEngine } from './embedding/engine.js';
import { ToolMMU, type ConcreteCall } from './mmu/pipeline.js';
import { StandaloneEntityResolver, extractEntityReferences, type EntityResolver } from './mmu/entity.js';
import { mapParametersDeterministic } from './mmu/param-mapper.js';
import { createLogger, logAuthCheck, logMcpCall, logProcessRestart, logVtiCall } from './observe/events.js';
import { MetricsRegistry } from './observe/metrics.js';
import { exportMetricsJson, exportMetricsPrometheus } from './observe/export.js';
import { runMigrations } from './persistence/migrations.js';
import { openDatabase } from './persistence/db.js';
import { ProcessManager } from './process/manager.js';
import { DockerRuntimeSpawner } from './process/runtime-docker.js';
import { DotnetRuntimeSpawner } from './process/runtime-dotnet.js';
import { GenericRuntimeSpawner } from './process/runtime-generic.js';
import { GoRuntimeSpawner } from './process/runtime-go.js';
import { NodeRuntimeSpawner } from './process/runtime-node.js';
import { PythonRuntimeSpawner } from './process/runtime-python.js';
import { RustRuntimeSpawner } from './process/runtime-rust.js';
import { ToolRegistry } from './registry/store.js';
import { healthToStatus } from './registry/health.js';
import { indexToolSchemas } from './registry/indexer.js';
import { ConnectionPool } from './transport/pool.js';
import { StdioMcpClient } from './transport/mcp-client.js';
import { ToolTLB } from './tlb/cache.js';
import { type TlbEntry, type TlbKey } from './tlb/entry.js';
import { TlbPersistence } from './tlb/persistence.js';
import { warmupTlb } from './tlb/warmup.js';
import { normalizeVirtualCall } from './vti/normalizer.js';
import {
  VirtualAction,
  type CallContext,
  type ExecutionMeta,
  type VirtualCall,
  type VirtualResult,
} from './vti/actions.js';
import { parseVirtualCall } from './vti/parser.js';
import { loadConfig } from './config/loader.js';
import type { TvlConfig } from './config/types.js';
import type { RegisterServerInput, RegisteredServer, TvlApi, TvlStatus } from './types.js';
import { ChainStorage } from './compiler/storage.js';
import { buildChainId } from './compiler/chain.js';
import { detectPatterns } from './compiler/pattern.js';
import { executeChain } from './compiler/executor.js';
import { inferDataFlow } from './compiler/data-flow.js';
import { classifyConfidence, decayConfidence } from './compiler/confidence.js';
import { isProcessAlive, readProcessMemoryKb, updateHealthScoreEma } from './process/health-probe.js';

export interface TvlCoreOptions {
  configPath?: string;
  config?: TvlConfig;
  entityResolver?: EntityResolver;
  embeddingEngine?: EmbeddingEngine;
  logger?: Logger;
}

function defaultContext(): CallContext {
  return {
    sessionId: 'standalone',
    userId: 'standalone',
    timestamp: Date.now(),
  };
}

function buildTlbKey(call: VirtualCall): TlbKey {
  return {
    action: call.action,
    channel: typeof call.via === 'string' ? call.via : undefined,
    sourceType: call.source?.type,
    operation: call.operation,
  };
}

function actionSeedCall(action: VirtualAction): VirtualCall {
  switch (action) {
    case VirtualAction.Send:
      return { action, content: 'warmup', target: 'warmup', context: defaultContext() };
    case VirtualAction.Fetch:
      return { action, target: 'warmup', context: defaultContext() };
    case VirtualAction.Store:
      return { action, content: 'warmup', destination: { type: 'memory', ref: 'warmup' }, context: defaultContext() };
    case VirtualAction.Schedule:
      return { action, content: 'warmup', when: { type: 'relative', expr: 'in 1 minute' }, context: defaultContext() };
    case VirtualAction.Search:
      return { action, query: 'warmup', context: defaultContext() };
    case VirtualAction.Transform:
      return { action, source: { type: 'memory', ref: 'warmup' }, operation: 'identity', context: defaultContext() };
    case VirtualAction.Monitor:
      return {
        action,
        source: { type: 'memory', ref: 'warmup' },
        condition: 'changed',
        context: defaultContext(),
      };
  }
}

export class TvlCore implements TvlApi {
  private readonly config: TvlConfig;
  private readonly db;
  private readonly registry: ToolRegistry;
  private readonly tlb: ToolTLB;
  private readonly tlbPersistence: TlbPersistence;
  private readonly authGraph: AuthGraph;
  private readonly embeddingEngine: EmbeddingEngine;
  private readonly entityResolver: EntityResolver;
  private readonly mmu: ToolMMU;
  private readonly processManager: ProcessManager;
  private readonly pool: ConnectionPool;
  private readonly metrics: MetricsRegistry;
  private readonly logger: Logger;
  private readonly chainStorage;
  private callsSincePatternCheck = 0;
  private readonly executionHistory: Array<{
    sessionId: string;
    call: VirtualCall;
    result: VirtualResult;
  }> = [];
  private healthLoopTimer: NodeJS.Timeout | null = null;
  private healthLoopRunning = false;

  constructor(options: TvlCoreOptions = {}) {
    this.config = options.config ?? loadConfig(options.configPath);
    this.db = openDatabase(this.config.core.dbPath);
    runMigrations(this.db, resolve(process.cwd(), 'src/persistence/schema.sql'));
    this.registry = new ToolRegistry(this.db);
    this.tlb = new ToolTLB({
      capacity: this.config.tlb.capacity,
      pinThreshold: this.config.tlb.pinThreshold,
      staleThreshold: this.config.tlb.staleThreshold,
    });
    this.tlbPersistence = new TlbPersistence(this.db);
    warmupTlb(this.tlb, { persistence: this.tlbPersistence.load() });
    this.logger = options.logger ?? createLogger(this.config.core.logLevel);
    this.metrics = new MetricsRegistry();
    const passphrase = process.env[this.config.auth.encryptionPassphraseEnv];
    this.authGraph = new AuthGraph(this.db, passphrase);
    this.embeddingEngine =
      options.embeddingEngine ??
      createEmbeddingEngine({
        modelPath: this.config.mmu.embeddingModelPath,
        dimension: this.config.mmu.embeddingDimension,
        preferOnnx: true,
      });
    this.entityResolver = options.entityResolver ?? new StandaloneEntityResolver();
    this.processManager = new ProcessManager([
      new NodeRuntimeSpawner(),
      new PythonRuntimeSpawner(),
      new RustRuntimeSpawner(),
      new GoRuntimeSpawner(),
      new DotnetRuntimeSpawner(),
      new DockerRuntimeSpawner(),
      new GenericRuntimeSpawner(),
    ]);
    this.pool = new ConnectionPool();
    this.mmu = new ToolMMU(
      this.entityResolver,
      this.registry,
      this.embeddingEngine,
      this.authGraph,
      this.config.mmu,
      undefined,
      (payload) => {
        this.metrics.incCounter('tvl_auth_checks_total', 1, {
          provider: payload.provider,
          result: payload.result,
        });
        logAuthCheck(this.logger, {
          provider: payload.provider,
          result: payload.result,
          tool: payload.toolId,
        });
      },
    );
    this.chainStorage = new ChainStorage(this.db);
  }

  anticipate(actions: VirtualAction[]): void {
    for (const action of actions) {
      void this.runAnticipation(action);
    }
  }

  private async runAnticipation(action: VirtualAction): Promise<void> {
    try {
      const resolved = await this.mmu.resolve(actionSeedCall(action));
      const tool = this.registry.getTool(resolved.toolId);
      if (!tool) return;
      const entry: TlbEntry = {
        key: buildTlbKey(actionSeedCall(action)),
        toolId: tool.id,
        serverId: tool.serverId,
        paramTemplate: tool.paramTemplate,
        hitCount: 0,
        missCount: 0,
        lastUsed: Date.now(),
        createdAt: Date.now(),
        avgLatencyMs: 0,
        successRate: 1,
      };
      this.tlb.insert(entry);
    } catch (error) {
      this.logger.debug({ action, err: String(error) }, 'anticipate_failed');
    }
  }

  async execute(rawCall: VirtualCall): Promise<VirtualResult> {
    return this.executeInternal(rawCall, true);
  }

  private async executeInternal(rawCall: VirtualCall, allowCompiledChain: boolean): Promise<VirtualResult> {
    const startedAt = performance.now();
    const call = normalizeVirtualCall(parseVirtualCall(rawCall));
    const context = call.context ?? defaultContext();
    call.context = context;
    const key = buildTlbKey(call);

    if (allowCompiledChain) {
      const compiledChainResult = await this.tryExecuteCompiledChain(call);
      if (compiledChainResult) {
        this.metrics.incCounter('tvl_vti_calls_total', 1, { action: call.action, status: 'success' });
        this.metrics.recordHistogram('tvl_vti_latency_ms', compiledChainResult.meta.latencyMs, {
          action: call.action,
        });
        this.recordExecution(context.sessionId, call, compiledChainResult);
        return compiledChainResult;
      }
    }

    let concrete: ConcreteCall;
    let source: ExecutionMeta['resolutionSource'] = 'mmu_resolve';
    const hit = this.tlb.lookup(key);
    if (hit) {
      this.metrics.incCounter('tvl_tlb_lookups_total', 1, { result: 'hit' });
      const fromTlb = await this.fromTlbHit(call, hit);
      if (fromTlb) {
        concrete = fromTlb;
        source = 'tlb_hit';
      } else {
        this.tlb.invalidate(key);
        concrete = await this.mmu.resolve(call);
        this.metrics.incCounter('tvl_mmu_resolutions_total', 1, { phase_reached: 'phase4' });
        this.metrics.recordHistogram('tvl_mmu_resolution_ms', concrete.trace.totalMs, { phase: 'total' });
        this.metrics.recordHistogram('tvl_mmu_resolution_ms', concrete.trace.capabilityMatchingMs, {
          phase: 'capability',
        });
      }
    } else {
      this.metrics.incCounter('tvl_tlb_lookups_total', 1, { result: 'miss' });
      concrete = await this.mmu.resolve(call);
      this.metrics.incCounter('tvl_mmu_resolutions_total', 1, { phase_reached: 'phase4' });
      this.metrics.recordHistogram('tvl_mmu_resolution_ms', concrete.trace.totalMs, { phase: 'total' });
      this.metrics.recordHistogram('tvl_mmu_resolution_ms', concrete.trace.capabilityMatchingMs, {
        phase: 'capability',
      });
      this.seedTlbFromResolution(call, concrete);
    }

    try {
      const mcpStartedAt = performance.now();
      const mcpResult = await this.invokeConcreteCall(concrete);
      const mcpLatencyMs = performance.now() - mcpStartedAt;
      const latencyMs = performance.now() - startedAt;
      const meta: ExecutionMeta = {
        resolvedTool: concrete.toolId,
        resolvedServer: concrete.serverId,
        resolutionSource: source,
        latencyMs,
        tokenCost: source === 'tlb_hit' ? 0 : 25,
      };
      this.logCall(context.sessionId, call, concrete, 'success', Math.round(latencyMs));
      logVtiCall(this.logger, {
        action: call.action,
        tlb: source === 'tlb_hit' ? 'hit' : 'miss',
        tool: concrete.toolId,
        server: concrete.serverId,
        latencyMs,
        status: 'success',
      });
      this.metrics.incCounter('tvl_vti_calls_total', 1, { action: call.action, status: 'success' });
      this.metrics.recordHistogram('tvl_vti_latency_ms', latencyMs, { action: call.action });
      this.metrics.incCounter('tvl_mcp_calls_total', 1, {
        server: concrete.serverId,
        tool: concrete.toolId,
        status: 'success',
      });
      this.metrics.recordHistogram('tvl_mcp_call_ms', mcpLatencyMs, { server: concrete.serverId });
      logMcpCall(this.logger, {
        server: concrete.serverId,
        tool: concrete.toolId,
        status: 'success',
        latencyMs: mcpLatencyMs,
      });
      this.registry.updateToolStats(concrete.toolId, true, latencyMs);
      this.postExecutionChainMaintenance();
      const result: VirtualResult = { status: { type: 'success' }, data: mcpResult, summary: 'ok', meta };
      this.recordExecution(context.sessionId, call, result);
      return result;
    } catch (error) {
      const latencyMs = performance.now() - startedAt;
      this.logCall(context.sessionId, call, concrete, 'error', Math.round(latencyMs));
      this.metrics.incCounter('tvl_vti_calls_total', 1, { action: call.action, status: 'error' });
      this.metrics.recordHistogram('tvl_vti_latency_ms', latencyMs, { action: call.action });
      this.metrics.incCounter('tvl_mcp_calls_total', 1, {
        server: concrete.serverId,
        tool: concrete.toolId,
        status: 'error',
      });
      this.metrics.recordHistogram('tvl_mcp_call_ms', latencyMs, { server: concrete.serverId });
      logMcpCall(this.logger, {
        server: concrete.serverId,
        tool: concrete.toolId,
        status: 'error',
        latencyMs,
      });
      this.registry.updateToolStats(concrete.toolId, false, latencyMs);
      return {
        status: {
          type: 'error',
          code: 'execution_failed',
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
        },
        meta: {
          resolvedTool: concrete.toolId,
          resolvedServer: concrete.serverId,
          resolutionSource: source,
          latencyMs,
          tokenCost: source === 'tlb_hit' ? 0 : 25,
        },
      };
    }
  }

  private async tryExecuteCompiledChain(call: VirtualCall): Promise<VirtualResult | null> {
    const chains = this.chainStorage
      .listActive()
      .filter(
        (chain) =>
          chain.confidence > this.config.compiler.deactivationThreshold &&
          this.chainMatchesTrigger(call, chain),
      )
      .sort((left, right) => right.confidence - left.confidence);

    for (const chain of chains) {
      const startedAt = performance.now();
      try {
        const result = await executeChain(chain, call, async (stepCall) =>
          this.executeInternal(stepCall, false),
        );
        const latencyMs = performance.now() - startedAt;
        if (result.status.type !== 'success') {
          this.metrics.incCounter('tvl_chain_executions_total', 1, {
            chain_id: chain.id,
            status: 'failed',
          });
          this.updateChainAfterExecution(chain, false, latencyMs);
          continue;
        }
        this.metrics.incCounter('tvl_chain_executions_total', 1, {
          chain_id: chain.id,
          status: 'success',
        });
        this.updateChainAfterExecution(chain, true, latencyMs);
        this.logger.info({ chainId: chain.id, latencyMs }, 'compiled_chain_execution');
        return {
          ...result,
          meta: {
            ...result.meta,
            resolutionSource: 'compiled_chain',
            latencyMs,
          },
        };
      } catch {
        const latencyMs = performance.now() - startedAt;
        this.metrics.incCounter('tvl_chain_executions_total', 1, {
          chain_id: chain.id,
          status: 'error',
        });
        this.updateChainAfterExecution(chain, false, latencyMs);
      }
    }

    return null;
  }

  private chainMatchesTrigger(
    call: VirtualCall,
    chain: ReturnType<ChainStorage['listActive']>[number],
  ): boolean {
    const first = [...chain.steps].sort((left, right) => left.order - right.order)[0];
    if (!first) return false;
    if (call.action !== first.action) return false;
    if (typeof first.channel === 'string') {
      return typeof call.via === 'string' && call.via === first.channel;
    }
    return true;
  }

  private updateChainAfterExecution(
    chain: ReturnType<ChainStorage['listActive']>[number],
    success: boolean,
    latencyMs: number,
  ): void {
    const nextExecutionCount = chain.executionCount + 1;
    const nextSuccessCount = chain.successCount + (success ? 1 : 0);
    const nextConfidence = success
      ? Math.min(1, chain.confidence + this.config.compiler.confidenceDecayAlpha)
      : decayConfidence(chain.confidence, this.config.compiler.confidenceDecayAlpha, 1);
    const avgTotalLatencyMs =
      (chain.avgTotalLatencyMs * chain.executionCount + latencyMs) / Math.max(nextExecutionCount, 1);

    const classification = classifyConfidence(
      nextConfidence,
      this.config.compiler.deactivationThreshold,
      this.config.compiler.deletionThreshold,
    );
    if (classification === 'delete') {
      this.chainStorage.delete(chain.id);
      return;
    }

    this.chainStorage.upsert({
      ...chain,
      executionCount: nextExecutionCount,
      successCount: nextSuccessCount,
      confidence: nextConfidence,
      avgTotalLatencyMs,
      lastExecuted: Date.now(),
    });
    if (classification === 'deactivated') {
      this.chainStorage.deactivate(chain.id);
    }
  }

  private recordExecution(sessionId: string, call: VirtualCall, result: VirtualResult): void {
    if (result.status.type !== 'success') return;
    this.executionHistory.push({ sessionId, call, result });
    if (this.executionHistory.length > 500) {
      this.executionHistory.splice(0, this.executionHistory.length - 500);
    }
  }

  private inferStepParamBindings(call: VirtualCall | undefined): Record<string, { type: 'from_original'; field: string }> {
    if (!call) return {};
    const bindings: Record<string, { type: 'from_original'; field: string }> = {};
    const directFields: Array<keyof VirtualCall> = [
      'target',
      'content',
      'query',
      'condition',
      'operation',
      'via',
      'source',
      'destination',
      'when',
    ];
    for (const field of directFields) {
      if (call[field] !== undefined) {
        bindings[String(field)] = { type: 'from_original', field: String(field) };
      }
    }
    if (call.opts && typeof call.opts === 'object') {
      for (const key of Object.keys(call.opts)) {
        bindings[`opts.${key}`] = { type: 'from_original', field: `opts.${key}` };
      }
    }
    return bindings;
  }

  private findExecutionSlice(
    sequence: VirtualAction[],
  ): Array<{ call: VirtualCall; result: VirtualResult }> | null {
    if (sequence.length === 0) return null;
    for (let start = 0; start <= this.executionHistory.length - sequence.length; start += 1) {
      const slice = this.executionHistory.slice(start, start + sequence.length);
      if (slice.length !== sequence.length) continue;
      const sessionId = slice[0].sessionId;
      const sameSession = slice.every((entry) => entry.sessionId === sessionId);
      if (!sameSession) continue;
      const sameActions = slice.every((entry, index) => entry.call.action === sequence[index]);
      if (!sameActions) continue;
      return slice.map((entry) => ({ call: entry.call, result: entry.result }));
    }
    return null;
  }

  async registerServer(input: RegisterServerInput): Promise<RegisteredServer> {
    const now = Date.now();
    const base: RegisteredServer = {
      id: input.id,
      name: input.name,
      description: input.description ?? '',
      transport: input.transport,
      runtime: input.runtime,
      status: { type: 'starting' },
      registeredAt: now,
      lastSeen: now,
      healthScore: 1,
      tools: [],
    };
    this.registry.upsertServer(base);
    const managed = await this.processManager.start(input.id, input.runtime);
    const client = await this.pool.getOrCreate(input.id, async () => new StdioMcpClient(this.toStdio(managed.process)));
    await client.initialize();
    const tools = await client.listTools();
    const indexed = await indexToolSchemas(
      input.id,
      tools.map((tool) => ({
        ...tool,
        inputSchema: tool.inputSchema ?? {},
      })),
      this.embeddingEngine,
    );
    this.registry.upsertTools(indexed);
    this.registry.markServerStatus(input.id, { type: 'healthy' });
    const server = this.registry.getServer(input.id);
    if (!server) throw new Error('registered_server_missing');
    return server;
  }

  async unregisterServer(serverId: string): Promise<void> {
    await this.pool.remove(serverId);
    await this.processManager.stop(serverId);
    this.tlb.invalidateByServer(serverId);
    this.registry.removeServer(serverId);
  }

  async getStatus(): Promise<TvlStatus> {
    const servers = this.registry.listServers().map((server) => ({
      id: server.id,
      status: server.status,
      toolCount: server.tools.length,
      healthScore: server.healthScore,
    }));
    const chains = this.chainStorage.listActive();
    this.metrics.setGauge('tvl_tlb_size', this.tlb.size());
    this.metrics.setGauge('tvl_tlb_hit_rate', this.tlb.hitRate());
    const statusCounts = new Map<string, number>();
    for (const server of servers) {
      statusCounts.set(server.status.type, (statusCounts.get(server.status.type) ?? 0) + 1);
    }
    for (const [status, count] of statusCounts.entries()) {
      this.metrics.setGauge('tvl_servers_total', count, { status });
    }
    this.metrics.setGauge('tvl_chains_active', chains.length);
    return {
      servers,
      tlbSize: this.tlb.size(),
      tlbHitRate: this.tlb.hitRate(),
      chainsActive: chains.length,
    };
  }

  async serve(): Promise<void> {
    if (this.healthLoopTimer) return;
    await this.healthCheckOnce();
    const intervalMs = Math.max(1_000, this.config.process.healthCheckIntervalSecs * 1_000);
    this.healthLoopTimer = setInterval(() => {
      void this.healthCheckOnce();
    }, intervalMs);
  }

  async healthCheckOnce(): Promise<void> {
    if (this.healthLoopRunning) return;
    this.healthLoopRunning = true;
    try {
      for (const proc of this.processManager.list()) {
        const server = this.registry.getServer(proc.serverId);
        if (!server) continue;

        if (!isProcessAlive(proc.pid)) {
          await this.restartServerProcess(proc.serverId, 'dead_process');
          continue;
        }

        const rssKb = readProcessMemoryKb(proc.pid);
        const memoryLimitKb = 512 * 1024;
        if (rssKb !== null && rssKb > memoryLimitKb * 1.5) {
          await this.restartServerProcess(proc.serverId, 'memory_limit_exceeded');
          continue;
        }

        const startedAt = performance.now();
        try {
          const managed = this.processManager.get(proc.serverId);
          if (!managed) {
            await this.restartServerProcess(proc.serverId, 'missing_process');
            continue;
          }
          const client = await this.pool.getOrCreate(
            proc.serverId,
            async () => new StdioMcpClient(this.toStdio(managed.process)),
          );
          await client.initialize();
          await this.withTimeout(client.listTools(), 5_000);
          const latencyMs = performance.now() - startedAt;
          this.applyServerHealth(proc.serverId, true, latencyMs);
        } catch {
          this.applyServerHealth(proc.serverId, false, 0);
        }
      }
    } finally {
      this.healthLoopRunning = false;
    }
  }

  private async restartServerProcess(serverId: string, reason: string): Promise<void> {
    const server = this.registry.getServer(serverId);
    if (!server) return;
    this.metrics.incCounter('tvl_process_restarts_total', 1, { server: serverId, reason });
    logProcessRestart(this.logger, { server: serverId, reason });
    await this.pool.remove(serverId).catch(() => undefined);
    await this.processManager.stop(serverId).catch(() => undefined);
    await this.processManager.start(serverId, server.runtime);
    this.applyServerHealth(serverId, false, 0);
  }

  private applyServerHealth(serverId: string, success: boolean, latencyMs: number): void {
    const server = this.registry.getServer(serverId);
    if (!server) return;
    const healthScore = updateHealthScoreEma(server.healthScore, success, 0.1);
    const updatedStatus = healthToStatus(healthScore);
    this.registry.upsertServer({
      ...server,
      status: updatedStatus,
      healthScore,
      lastSeen: Date.now(),
    });
    if (latencyMs > 0) {
      this.metrics.recordHistogram('tvl_mcp_call_ms', latencyMs, { server: serverId });
    }
  }

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`timeout_after_${timeoutMs}ms`));
      }, timeoutMs);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  exportMetrics(format: 'prometheus' | 'json' = 'prometheus'): string {
    return format === 'json'
      ? exportMetricsJson(this.metrics)
      : exportMetricsPrometheus(this.metrics);
  }

  getMetricsSnapshot(): ReturnType<MetricsRegistry['snapshot']> {
    return this.metrics.snapshot();
  }

  async listChains(): Promise<ReturnType<ChainStorage['listActive']>> {
    return this.chainStorage.listActive();
  }

  async inspectChain(id: string): Promise<ReturnType<ChainStorage['listActive']>[number] | null> {
    return this.chainStorage.listActive().find((chain) => chain.id === id) ?? null;
  }

  async invalidateChain(id: string): Promise<void> {
    this.chainStorage.deactivate(id);
  }

  async shutdown(): Promise<void> {
    if (this.healthLoopTimer) {
      clearInterval(this.healthLoopTimer);
      this.healthLoopTimer = null;
    }
    this.healthLoopRunning = false;
    this.tlbPersistence.save(this.tlb.entriesSnapshot());
    await this.pool.closeAll();
    await this.processManager.shutdownAll();
    this.db.close();
  }

  private async fromTlbHit(call: VirtualCall, hit: TlbEntry): Promise<ConcreteCall | null> {
    const tool = this.registry.getTool(hit.toolId);
    if (!tool) return null;
    const refs = extractEntityReferences(call);
    const entities = refs.length > 0 ? await this.entityResolver.resolve(refs[0], call.context) : [];
    const mapped = mapParametersDeterministic({ call, tool, entities });
    if (mapped.missingRequired.length > 0) return null;
    return {
      toolId: tool.id,
      serverId: tool.serverId,
      params: mapped.concrete,
      tlbEntry: hit,
      trace: {
        capabilityMatchingMs: 0,
        paramMappingMs: 0,
        schemaValidationMs: 0,
        totalMs: 0,
        llmInferenceUsed: false,
        candidatesEvaluated: 0,
      },
    };
  }

  private seedTlbFromResolution(call: VirtualCall, concrete: ConcreteCall): void {
    const tool = this.registry.getTool(concrete.toolId);
    if (!tool) return;
    const entry: TlbEntry = {
      key: buildTlbKey(call),
      toolId: tool.id,
      serverId: tool.serverId,
      paramTemplate: tool.paramTemplate,
      hitCount: 0,
      missCount: 0,
      lastUsed: Date.now(),
      createdAt: Date.now(),
      avgLatencyMs: 0,
      successRate: 1,
    };
    this.tlb.insert(entry);
  }

  private async invokeConcreteCall(concrete: ConcreteCall): Promise<unknown> {
    const breaker = this.pool.breakerFor(concrete.serverId);
    if (!breaker.canExecute()) {
      throw new Error('circuit_breaker_open');
    }
    const server = this.registry.getServer(concrete.serverId);
    if (!server) throw new Error(`server_not_registered:${concrete.serverId}`);
    let managed = this.processManager.get(concrete.serverId);
    if (!managed || managed.process.killed || managed.process.exitCode !== null) {
      const reason = !managed
        ? 'missing_process'
        : managed.process.killed
          ? 'killed'
          : 'exited';
      this.metrics.incCounter('tvl_process_restarts_total', 1, {
        server: concrete.serverId,
        reason,
      });
      logProcessRestart(this.logger, { server: concrete.serverId, reason });
      await this.pool.remove(concrete.serverId).catch(() => undefined);
      if (managed) {
        await this.processManager.stop(concrete.serverId).catch(() => undefined);
      }
      managed = await this.processManager.start(concrete.serverId, server.runtime);
    }
    const client = await this.pool.getOrCreate(concrete.serverId, async () => new StdioMcpClient(this.toStdio(managed.process)));
    try {
      await client.initialize();
      const tool = this.registry.getTool(concrete.toolId);
      const toolName = tool?.name ?? concrete.toolId.split('.').at(-1) ?? concrete.toolId;
      const result = await client.callTool(toolName, concrete.params);
      breaker.recordSuccess();
      return result;
    } catch (error) {
      breaker.recordFailure();
      throw error;
    }
  }

  private toStdio(child: unknown): ChildProcessWithoutNullStreams {
    return child as ChildProcessWithoutNullStreams;
  }

  private logCall(
    sessionId: string,
    call: VirtualCall,
    concrete: ConcreteCall,
    status: 'success' | 'error',
    latencyMs: number,
  ): void {
    this.db
      .prepare(
        `
      INSERT INTO call_log (session_id, action, channel, source_type, operation, resolved_tool, resolved_server, status, latency_ms)
      VALUES (@session_id, @action, @channel, @source_type, @operation, @resolved_tool, @resolved_server, @status, @latency_ms)
    `,
      )
      .run({
        session_id: sessionId,
        action: call.action,
        channel: typeof call.via === 'string' ? call.via : null,
        source_type: call.source?.type ?? null,
        operation: call.operation ?? null,
        resolved_tool: concrete.toolId,
        resolved_server: concrete.serverId,
        status,
        latency_ms: latencyMs,
      });
  }

  private postExecutionChainMaintenance(): void {
    this.callsSincePatternCheck += 1;
    if (this.callsSincePatternCheck < this.config.compiler.patternCheckInterval) return;
    this.callsSincePatternCheck = 0;
    const rows = this.db
      .prepare(
        `
      SELECT session_id, action, status, timestamp
      FROM call_log
      ORDER BY id DESC
      LIMIT 500
    `,
      )
      .all() as Array<{ session_id: string; action: VirtualAction; status: string; timestamp: string }>;
    const entries = rows.map((row) => ({
      sessionId: row.session_id,
      action: row.action,
      timestamp: Date.parse(row.timestamp),
      success: row.status === 'success',
    }));
    const patterns = detectPatterns(entries, this.config.compiler.minExecutionsToCompile);
    for (const pattern of patterns) {
      const id = buildChainId(pattern.sequence);
      const executionSlice = this.findExecutionSlice(pattern.sequence);
      const dataFlow = executionSlice ? inferDataFlow(executionSlice) : [];
      const chain = {
        id,
        triggerEmbedding: new Float32Array(this.config.mmu.embeddingDimension),
        triggerExamples: [pattern.sequence.join(' -> ')],
        steps: pattern.sequence.map((action, index) => ({
          order: index,
          action,
          channel:
            executionSlice && typeof executionSlice[index]?.call.via === 'string'
              ? executionSlice[index].call.via
              : undefined,
          paramBindings: this.inferStepParamBindings(executionSlice?.[index]?.call),
        })),
        dataFlow,
        executionCount: pattern.frequency,
        successCount: pattern.frequency,
        confidence: 1,
        avgTotalLatencyMs: 0,
        compiledAt: Date.now(),
        lastExecuted: Date.now(),
      };
      this.chainStorage.upsert(chain);
    }
  }
}

export * from './types.js';
export * from './vti/actions.js';
export * from './vti/parser.js';
export * from './vti/normalizer.js';
