import type Database from 'better-sqlite3';

import type { RegisteredServer, RegisteredTool, ServerStatus } from '../types.js';
import type { VirtualAction } from '../vti/actions.js';

export class RegistryError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'RegistryError';
    this.context = context;
  }
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function embeddingToBuffer(input: Float32Array): Buffer {
  return Buffer.from(input.buffer);
}

export interface SemanticToolMatch {
  toolId: string;
  distance: number;
}

export class ToolRegistry {
  private static vecWarningEmittedGlobal = false;
  private db: Database.Database;
  private vecEnabled: boolean;

  constructor(db: Database.Database) {
    this.db = db;
    this.vecEnabled = this.detectVecEnabled();
  }

  private detectVecEnabled(): boolean {
    const row = this.db
      .prepare(`SELECT sql FROM sqlite_master WHERE name = 'tool_embeddings' LIMIT 1`)
      .get() as { sql?: string } | undefined;
    const sql = row?.sql;
    const enabled = typeof sql === 'string' && sql.toLowerCase().includes('using vec0');
    if (!enabled) {
      this.warnVecUnavailable('schema_not_vec0');
    }
    return enabled;
  }

  private warnVecUnavailable(reason: string): void {
    if (ToolRegistry.vecWarningEmittedGlobal) return;
    ToolRegistry.vecWarningEmittedGlobal = true;
    process.emitWarning('sqlite-vec extension unavailable; semantic matching degrades to exact match', {
      code: 'TVL_VEC_DISABLED',
      detail: reason,
    });
  }

  isVectorSearchEnabled(): boolean {
    return this.vecEnabled;
  }

  findSemanticToolMatches(queryEmbedding: Float32Array, limit = 20): SemanticToolMatch[] {
    if (!this.vecEnabled) return [];
    try {
      const rows = this.db
        .prepare(
          `
        SELECT tool_id, distance
        FROM tool_embeddings
        WHERE embedding MATCH ?
        ORDER BY distance
        LIMIT ?
      `,
        )
        .all(embeddingToBuffer(queryEmbedding), limit) as Array<{ tool_id: string; distance: number }>;
      return rows.map((row) => ({
        toolId: row.tool_id,
        distance: row.distance,
      }));
    } catch (error) {
      this.vecEnabled = false;
      this.warnVecUnavailable(error instanceof Error ? error.message : String(error));
      return [];
    }
  }

  upsertServer(server: RegisteredServer): void {
    this.db
      .prepare(
        `
      INSERT INTO servers (id, name, description, transport_config, runtime_config, status, last_seen, health_score)
      VALUES (@id, @name, @description, @transport_config, @runtime_config, @status, @last_seen, @health_score)
      ON CONFLICT(id) DO UPDATE SET
        name=excluded.name,
        description=excluded.description,
        transport_config=excluded.transport_config,
        runtime_config=excluded.runtime_config,
        status=excluded.status,
        last_seen=excluded.last_seen,
        health_score=excluded.health_score
    `,
      )
      .run({
        id: server.id,
        name: server.name,
        description: server.description,
        transport_config: JSON.stringify(server.transport),
        runtime_config: JSON.stringify(server.runtime),
        status: JSON.stringify(server.status),
        last_seen: new Date(server.lastSeen).toISOString(),
        health_score: server.healthScore,
      });
  }

  markServerStatus(serverId: string, status: ServerStatus): void {
    this.db
      .prepare('UPDATE servers SET status=@status, last_seen=@last_seen WHERE id=@id')
      .run({ id: serverId, status: JSON.stringify(status), last_seen: new Date().toISOString() });
  }

  removeServer(serverId: string): void {
    const tx = this.db.transaction((id: string) => {
      this.db.prepare('DELETE FROM tool_embeddings WHERE tool_id IN (SELECT id FROM tools WHERE server_id = ?)').run(id);
      this.db.prepare('DELETE FROM tools WHERE server_id = ?').run(id);
      this.db.prepare('DELETE FROM servers WHERE id = ?').run(id);
    });
    tx(serverId);
  }

  removeTool(toolId: string): void {
    const tx = this.db.transaction((id: string) => {
      this.db.prepare('DELETE FROM tool_embeddings WHERE tool_id = ?').run(id);
      this.db.prepare('DELETE FROM tools WHERE id = ?').run(id);
    });
    tx(toolId);
  }

  upsertTool(tool: RegisteredTool): void {
    this.upsertTools([tool]);
  }

  listServers(): RegisteredServer[] {
    const rows = this.db
      .prepare(
        `
      SELECT id, name, description, transport_config, runtime_config, status, registered_at, last_seen, health_score
      FROM servers
    `,
      )
      .all() as Array<{
      id: string;
      name: string;
      description: string;
      transport_config: string;
      runtime_config: string;
      status: string;
      registered_at: string;
      last_seen: string | null;
      health_score: number;
    }>;
    const tools = this.listTools();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description ?? '',
      transport: parseJson(row.transport_config, { type: 'stdio' }),
      runtime: parseJson(row.runtime_config, { runtime: 'remote' }),
      status: parseJson<ServerStatus>(row.status, { type: 'stopped' }),
      registeredAt: Date.parse(row.registered_at),
      lastSeen: row.last_seen ? Date.parse(row.last_seen) : Date.now(),
      healthScore: row.health_score ?? 1,
      tools: tools.filter((tool) => tool.serverId === row.id),
    }));
  }

  getServer(serverId: string): RegisteredServer | null {
    return this.listServers().find((item) => item.id === serverId) ?? null;
  }

  upsertTools(tools: RegisteredTool[]): void {
    const upsertTool = this.db.prepare(
      `
      INSERT INTO tools (
        id, server_id, name, description, input_schema, mapped_actions, mapped_channels,
        param_template, required_auth, avg_latency_ms, success_rate, call_count
      ) VALUES (
        @id, @server_id, @name, @description, @input_schema, @mapped_actions, @mapped_channels,
        @param_template, @required_auth, @avg_latency_ms, @success_rate, @call_count
      )
      ON CONFLICT(id) DO UPDATE SET
        server_id=excluded.server_id,
        name=excluded.name,
        description=excluded.description,
        input_schema=excluded.input_schema,
        mapped_actions=excluded.mapped_actions,
        mapped_channels=excluded.mapped_channels,
        param_template=excluded.param_template,
        required_auth=excluded.required_auth,
        avg_latency_ms=excluded.avg_latency_ms,
        success_rate=excluded.success_rate,
        call_count=excluded.call_count
    `,
    );
    const upsertEmbedding = this.db.prepare(
      `
      INSERT INTO tool_embeddings (tool_id, embedding) VALUES (?, ?)
      ON CONFLICT(tool_id) DO UPDATE SET embedding=excluded.embedding
    `,
    );
    const tx = this.db.transaction((rows: RegisteredTool[]) => {
      for (const tool of rows) {
        upsertTool.run({
          id: tool.id,
          server_id: tool.serverId,
          name: tool.name,
          description: tool.description,
          input_schema: JSON.stringify(tool.inputSchema),
          mapped_actions: JSON.stringify(tool.mappedActions),
          mapped_channels: JSON.stringify(tool.mappedChannels),
          param_template: JSON.stringify(tool.paramTemplate),
          required_auth: JSON.stringify(tool.requiredAuth),
          avg_latency_ms: tool.avgLatencyMs,
          success_rate: tool.successRate,
          call_count: tool.callCount,
        });
        if (tool.descriptionEmbedding) {
          upsertEmbedding.run(tool.id, embeddingToBuffer(tool.descriptionEmbedding));
        }
      }
    });
    tx(tools);
  }

  listTools(): RegisteredTool[] {
    const rows = this.db
      .prepare(
        `
      SELECT id, server_id, name, description, input_schema, mapped_actions, mapped_channels,
             param_template, required_auth, avg_latency_ms, success_rate, call_count
      FROM tools
    `,
      )
      .all() as Array<{
      id: string;
      server_id: string;
      name: string;
      description: string;
      input_schema: string;
      mapped_actions: string;
      mapped_channels: string;
      param_template: string;
      required_auth: string;
      avg_latency_ms: number;
      success_rate: number;
      call_count: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      serverId: row.server_id,
      name: row.name,
      description: row.description ?? '',
      inputSchema: parseJson(row.input_schema, {}),
      mappedActions: parseJson<VirtualAction[]>(row.mapped_actions, []),
      mappedChannels: parseJson<string[]>(row.mapped_channels, []),
      paramTemplate: parseJson(row.param_template, {}),
      requiredAuth: parseJson(row.required_auth, []),
      avgLatencyMs: row.avg_latency_ms ?? 0,
      successRate: row.success_rate ?? 1,
      callCount: row.call_count ?? 0,
    }));
  }

  getTool(toolId: string): RegisteredTool | null {
    return this.listTools().find((tool) => tool.id === toolId) ?? null;
  }

  listToolsByAction(action: VirtualAction): RegisteredTool[] {
    return this.listTools().filter((tool) => tool.mappedActions.includes(action));
  }

  updateToolStats(toolId: string, success: boolean, latencyMs: number): void {
    const tool = this.getTool(toolId);
    if (!tool) return;
    const callCount = tool.callCount + 1;
    const successCount = Math.round(tool.successRate * tool.callCount) + (success ? 1 : 0);
    const successRate = successCount / callCount;
    const avgLatencyMs = (tool.avgLatencyMs * tool.callCount + latencyMs) / callCount;
    this.db
      .prepare(
        `
      UPDATE tools
      SET call_count=@call_count, success_rate=@success_rate, avg_latency_ms=@avg_latency
      WHERE id=@id
    `,
      )
      .run({ id: toolId, call_count: callCount, success_rate: successRate, avg_latency: avgLatencyMs });
  }
}
