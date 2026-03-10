import type Database from 'better-sqlite3';

import type { CompiledChain } from './chain.js';

export class ChainStorage {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  upsert(chain: CompiledChain): void {
    this.db
      .prepare(
        `
      INSERT INTO chains (
        id, name, trigger_embedding, trigger_examples, steps, data_flow,
        execution_count, success_count, confidence, compiled_at, last_executed, active
      ) VALUES (
        @id, @name, @trigger_embedding, @trigger_examples, @steps, @data_flow,
        @execution_count, @success_count, @confidence, @compiled_at, @last_executed, @active
      )
      ON CONFLICT(id) DO UPDATE SET
        name=excluded.name,
        trigger_embedding=excluded.trigger_embedding,
        trigger_examples=excluded.trigger_examples,
        steps=excluded.steps,
        data_flow=excluded.data_flow,
        execution_count=excluded.execution_count,
        success_count=excluded.success_count,
        confidence=excluded.confidence,
        compiled_at=excluded.compiled_at,
        last_executed=excluded.last_executed,
        active=excluded.active
    `,
      )
      .run({
        id: chain.id,
        name: chain.name ?? null,
        trigger_embedding: Buffer.from(chain.triggerEmbedding.buffer),
        trigger_examples: JSON.stringify(chain.triggerExamples),
        steps: JSON.stringify(chain.steps),
        data_flow: JSON.stringify(chain.dataFlow),
        execution_count: chain.executionCount,
        success_count: chain.successCount,
        confidence: chain.confidence,
        compiled_at: new Date(chain.compiledAt).toISOString(),
        last_executed: chain.lastExecuted ? new Date(chain.lastExecuted).toISOString() : null,
        active: 1,
      });
  }

  listActive(): CompiledChain[] {
    const rows = this.db
      .prepare(
        `
      SELECT id, name, trigger_embedding, trigger_examples, steps, data_flow,
             execution_count, success_count, confidence, compiled_at, last_executed
      FROM chains
      WHERE active = 1
    `,
      )
      .all() as Array<{
      id: string;
      name: string | null;
      trigger_embedding: Buffer;
      trigger_examples: string;
      steps: string;
      data_flow: string;
      execution_count: number;
      success_count: number;
      confidence: number;
      compiled_at: string;
      last_executed: string | null;
    }>;
    return rows.map((row) => ({
      id: row.id,
      name: row.name ?? undefined,
      triggerEmbedding: new Float32Array(
        row.trigger_embedding.buffer,
        row.trigger_embedding.byteOffset,
        Math.floor(row.trigger_embedding.byteLength / Float32Array.BYTES_PER_ELEMENT),
      ),
      triggerExamples: JSON.parse(row.trigger_examples) as string[],
      steps: JSON.parse(row.steps),
      dataFlow: JSON.parse(row.data_flow),
      executionCount: row.execution_count,
      successCount: row.success_count,
      confidence: row.confidence,
      avgTotalLatencyMs: 0,
      compiledAt: Date.parse(row.compiled_at),
      lastExecuted: row.last_executed ? Date.parse(row.last_executed) : 0,
    }));
  }

  deactivate(chainId: string): void {
    this.db.prepare('UPDATE chains SET active = 0 WHERE id = ?').run(chainId);
  }

  delete(chainId: string): void {
    this.db.prepare('DELETE FROM chains WHERE id = ?').run(chainId);
  }
}

