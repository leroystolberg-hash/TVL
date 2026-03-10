import { resolve } from 'node:path';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

import type { Logger } from 'pino';

import { AuthGraph } from './auth/graph.js';
import { createEmbeddingEngine, type EmbeddingEngine } from './embedding/engine.js';
import { ToolMMU, type ConcreteCall } from './mmu/pipeline.js';
import { StandaloneEntityResolver, extractEntityReferences, type EntityResolver } from './mmu/entity.js';
import { mapParametersDeterministic } from './mmu/param-mapper.js';
import { createLogger, logVtiCall } from './observe/events.js';
import { MetricsRegistry } from './observe/metrics.js';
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
    const startedAt = performance.now();
    const call = normalizeVirtualCall(parseVirtualCall(rawCall));
    const context = call.context ?? defaultContext();
    call.context = context;
    const key = buildTlbKey(call);
    this.metrics.incCounter('tvl_vti_calls_total');
    this.metrics.incCounter('tvl_tlb_lookups_total');

    let concrete: ConcreteCall;
    let source: ExecutionMeta['resolutionSource'] = 'mmu_resolve';
    const hit = this.tlb.lookup(key);
    if (hit) {
      const fromTlb = await this.fromTlbHit(call, hit);
      if (fromTlb) {
        concrete = fromTlb;
        source = 'tlb_hit';
      } else {
        this.tlb.invalidate(key);
        concrete = await this.mmu.resolve(call);
      }
    } else {
      concrete = await this.mmu.resolve(call);
      this.seedTlbFromResolution(call, concrete);
    }

    try {
      this.metrics.incCounter('tvl_mcp_calls_total');
      const mcpResult = await this.invokeConcreteCall(concrete);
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
      this.registry.updateToolStats(concrete.toolId, true, latencyMs);
      this.postExecutionChainMaintenance();
      return { status: { type: 'success' }, data: mcpResult, summary: 'ok', meta };
    } catch (error) {
      const latencyMs = performance.now() - startedAt;
      this.logCall(context.sessionId, call, concrete, 'error', Math.round(latencyMs));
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
    this.metrics.setGauge('tvl_servers_total', servers.length);
    this.metrics.setGauge('tvl_chains_active', chains.length);
    return {
      servers,
      tlbSize: this.tlb.size(),
      tlbHitRate: this.tlb.hitRate(),
      chainsActive: chains.length,
    };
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
      await this.pool.remove(concrete.serverId).catch(() => undefined);
      if (managed) {
        await this.processManager.stop(concrete.serverId).catch(() => undefined);
      }
      managed = await this.processManager.start(concrete.serverId, server.runtime);
    }
    const client = await this.pool.getOrCreate(concrete.serverId, async () => new StdioMcpClient(this.toStdio(managed.process)));
    try {
      await client.initialize();
      const result = await client.callTool(concrete.toolId.split('.').at(-1) ?? concrete.toolId, concrete.params);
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
      const chain = {
        id,
        triggerEmbedding: new Float32Array(this.config.mmu.embeddingDimension),
        triggerExamples: [pattern.sequence.join(' -> ')],
        steps: pattern.sequence.map((action, index) => ({ order: index, action, paramBindings: {} })),
        dataFlow: [],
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
