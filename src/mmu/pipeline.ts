import type { AuthGraph } from '../auth/graph.js';
import type { MmuConfig } from '../config/types.js';
import type { EmbeddingEngine } from '../embedding/engine.js';
import type { TlbEntry, TlbKey } from '../tlb/entry.js';
import type { ToolRegistry } from '../registry/store.js';
import type { VirtualCall } from '../vti/actions.js';
import { matchCapability } from './capability.js';
import { buildClarifyRequired } from './escalation.js';
import { extractEntityReferences, isAmbiguous, type EntityResolver, type ResolvedEntity } from './entity.js';
import { inferMissingParameters } from './param-inference.js';
import { mapParametersDeterministic } from './param-mapper.js';
import { ValidationError, validateSchema } from './schema-validator.js';

export interface ConcreteCall {
  toolId: string;
  serverId: string;
  params: Record<string, unknown>;
  tlbEntry?: TlbEntry;
  trace: ResolutionTrace;
}

export interface ResolutionTrace {
  entityResolutionMs?: number;
  capabilityMatchingMs: number;
  paramMappingMs: number;
  schemaValidationMs: number;
  totalMs: number;
  llmInferenceUsed: boolean;
  candidatesEvaluated: number;
}

export interface MmuTlbStub {
  onResolutionHint(key: TlbKey, toolId: string, serverId: string): void;
}

export class NoopMmuTlbStub implements MmuTlbStub {
  onResolutionHint(): void {
    return;
  }
}

export class MmuError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'MmuError';
    this.context = context;
  }
}

export class ToolMMU {
  private readonly entityResolver: EntityResolver;
  private readonly registry: ToolRegistry;
  private readonly embeddingEngine: EmbeddingEngine;
  private readonly authGraph: AuthGraph;
  private readonly config: MmuConfig;
  private readonly tlbStub: MmuTlbStub;
  private readonly onAuthCheck?: (payload: {
    provider: string;
    result: 'valid' | 'missing';
    toolId: string;
  }) => void;

  constructor(
    entityResolver: EntityResolver,
    registry: ToolRegistry,
    embeddingEngine: EmbeddingEngine,
    authGraph: AuthGraph,
    config: MmuConfig,
    tlbStub: MmuTlbStub = new NoopMmuTlbStub(),
    onAuthCheck?: (payload: {
      provider: string;
      result: 'valid' | 'missing';
      toolId: string;
    }) => void,
  ) {
    this.entityResolver = entityResolver;
    this.registry = registry;
    this.embeddingEngine = embeddingEngine;
    this.authGraph = authGraph;
    this.config = config;
    this.tlbStub = tlbStub;
    this.onAuthCheck = onAuthCheck;
  }

  async resolve(call: VirtualCall): Promise<ConcreteCall> {
    const trace: Partial<ResolutionTrace> = { llmInferenceUsed: false, candidatesEvaluated: 0 };
    const t0 = performance.now();

    const entities = await this.resolveEntities(call);
    trace.entityResolutionMs = performance.now() - t0;

    const t1 = performance.now();
    const match = await matchCapability({
      call,
      registry: this.registry,
      embeddingEngine: this.embeddingEngine,
      authGraph: this.authGraph,
      minScore: this.config.minMatchScore,
      onAuthCheck: this.onAuthCheck,
    });
    trace.capabilityMatchingMs = performance.now() - t1;
    trace.candidatesEvaluated = match.candidatesEvaluated;

    const t2 = performance.now();
    const mapped = mapParametersDeterministic({ call, tool: match.tool, entities });
    let concrete = mapped.concrete;
    if (mapped.missingRequired.length > 0) {
      const inferred = await inferMissingParameters({
        endpoint: this.config.llmEndpoint,
        model: this.config.llmModel,
        maxTokens: this.config.llmMaxTokens,
        timeoutMs: this.config.llmTimeoutMs,
        call,
        tool: match.tool,
        partial: concrete,
        missing: mapped.missingRequired,
      });
      concrete = { ...concrete, ...inferred };
      trace.llmInferenceUsed = true;
    }
    trace.paramMappingMs = performance.now() - t2;

    const t3 = performance.now();
    let validated: Record<string, unknown>;
    try {
      validated = validateSchema(concrete, match.tool.inputSchema);
    } catch (error) {
      if (error instanceof ValidationError) {
        throw new MmuError('schema_escalation_required', {
          clarify: buildClarifyRequired({
            message: error.message,
            schema: match.tool.inputSchema,
            partialParams: concrete,
            toolId: match.tool.id,
          }),
        });
      }
      throw error;
    }
    trace.schemaValidationMs = performance.now() - t3;
    trace.totalMs = performance.now() - t0;

    this.tlbStub.onResolutionHint(
      {
        action: call.action,
        channel: typeof call.via === 'string' ? call.via : undefined,
        sourceType: call.source?.type,
        operation: call.operation,
      },
      match.tool.id,
      match.tool.serverId,
    );

    return {
      toolId: match.tool.id,
      serverId: match.tool.serverId,
      params: validated,
      trace: trace as ResolutionTrace,
    };
  }

  private async resolveEntities(call: VirtualCall): Promise<ResolvedEntity[]> {
    const refs = extractEntityReferences(call);
    if (refs.length === 0) return [];
    const out: ResolvedEntity[] = [];
    for (const ref of refs) {
      const entities = await this.entityResolver.resolve(ref, call.context);
      if (isAmbiguous(entities)) {
        throw new MmuError('entity_ambiguous', {
          reference: ref,
          options: entities.map((item) => item.entityId ?? item.originalRef),
        });
      }
      out.push(...entities);
    }
    return out;
  }
}
