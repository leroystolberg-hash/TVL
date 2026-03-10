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
}): Promise<CapabilityMatch> {
  const tools = input.registry.listTools();
  if (tools.length === 0) throw new MatchError('no_tools_registered');
  await input.embeddingEngine.embed(`${input.call.action}:${input.call.via ? JSON.stringify(input.call.via) : 'none'}`);
  const authScoreByToolId = new Map<string, number>();
  for (const tool of tools) {
    authScoreByToolId.set(tool.id, input.authGraph.authScoreForTool(tool));
  }
  const healthScoreByServerId = new Map(
    input.registry.listServers().map((server) => [server.id, server.healthScore] as const),
  );
  const ranked = rankCapabilityCandidates({
    call: input.call,
    tools,
    authScoreByToolId,
    healthScoreByServerId,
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

