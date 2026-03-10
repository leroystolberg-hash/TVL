import type { AuthGraph } from '../auth/graph.js';
import type { EmbeddingEngine } from '../embedding/engine.js';
import { rankCapabilityCandidates } from '../registry/capability-graph.js';
import type { ToolRegistry } from '../registry/store.js';
import type { RegisteredTool } from '../types.js';
import type { VirtualCall } from '../vti/actions.js';

export class MatchError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'MatchError';
    this.context = context;
  }
}

export interface CapabilityMatch {
  tool: RegisteredTool;
  score: number;
  candidatesEvaluated: number;
}

export async function matchCapability(input: {
  call: VirtualCall;
  registry: ToolRegistry;
  embeddingEngine: EmbeddingEngine;
  authGraph: AuthGraph;
  minScore: number;
  onAuthCheck?: (payload: { provider: string; result: 'valid' | 'missing'; toolId: string }) => void;
}): Promise<CapabilityMatch> {
  const allTools = input.registry.listTools();
  if (allTools.length === 0) throw new MatchError('no_tools_registered');

  const channel = typeof input.call.via === 'string' ? input.call.via : '';
  const operation = input.call.operation ?? '';
  const queryText = `${input.call.action} ${channel} ${operation}`.trim();
  const queryEmbedding = await input.embeddingEngine.embed(queryText);

  const semanticMatches = input.registry.findSemanticToolMatches(queryEmbedding, 20);
  const semanticDistanceByToolId = new Map<string, number>();
  for (const item of semanticMatches) {
    semanticDistanceByToolId.set(item.toolId, item.distance);
  }
  const candidateTools =
    input.registry.isVectorSearchEnabled() && semanticMatches.length > 0
      ? allTools.filter((tool) => semanticDistanceByToolId.has(tool.id))
      : allTools;

  const authScoreByToolId = new Map<string, number>();
  for (const tool of candidateTools) {
    const score = input.authGraph.authScoreForTool(tool);
    authScoreByToolId.set(tool.id, score);
    if (tool.requiredAuth.length === 0) {
      input.onAuthCheck?.({ provider: 'none', result: 'valid', toolId: tool.id });
    } else {
      for (const requirement of tool.requiredAuth) {
        input.onAuthCheck?.({
          provider: requirement.provider,
          result: score >= 1 ? 'valid' : 'missing',
          toolId: tool.id,
        });
      }
    }
  }
  const healthScoreByServerId = new Map(
    input.registry.listServers().map((server) => [server.id, server.healthScore] as const),
  );
  const ranked = rankCapabilityCandidates({
    call: input.call,
    tools: candidateTools,
    authScoreByToolId,
    healthScoreByServerId,
    semanticDistanceByToolId,
  });
  if (ranked.length === 0) throw new MatchError('no_capability_match', { action: input.call.action });
  const best = ranked[0];
  if (best.score < input.minScore) {
    throw new MatchError('capability_score_below_threshold', {
      score: best.score,
      threshold: input.minScore,
      toolId: best.tool.id,
    });
  }
  return { tool: best.tool, score: best.score, candidatesEvaluated: ranked.length };
}
