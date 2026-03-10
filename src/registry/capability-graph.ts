import type { RegisteredTool } from '../types.js';
import type { VirtualCall } from '../vti/actions.js';

export interface RankedTool {
  tool: RegisteredTool;
  score: number;
  semanticRank: number;
  capabilityRank: number;
  authRank: number;
  healthRank: number;
  latencyRank: number;
  preferenceRank: number;
}

function hasChannel(call: VirtualCall, tool: RegisteredTool): boolean {
  if (!call.via || typeof call.via !== 'string') return true;
  return tool.mappedChannels.length === 0 || tool.mappedChannels.includes(call.via);
}

function baseCapabilityScore(call: VirtualCall, tool: RegisteredTool): number {
  const actionMatch = tool.mappedActions.includes(call.action);
  if (!actionMatch) return 0;
  if (!hasChannel(call, tool)) return 0;
  return 1;
}

function sortAndRank<T>(
  items: T[],
  signal: (item: T) => number,
): Map<T, number> {
  const sorted = [...items].sort((left, right) => {
    const delta = signal(right) - signal(left);
    if (delta !== 0) return delta;
    return 0;
  });
  const out = new Map<T, number>();
  sorted.forEach((item, index) => {
    out.set(item, index + 1);
  });
  return out;
}

function rrfScore(ranks: number[], k = 60): number {
  let score = 0;
  for (const rank of ranks) {
    score += 1 / (k + rank);
  }
  return score;
}

export function rankCapabilityCandidates(input: {
  call: VirtualCall;
  tools: RegisteredTool[];
  authScoreByToolId?: Map<string, number>;
  healthScoreByServerId?: Map<string, number>;
  preferenceScoreByToolId?: Map<string, number>;
  semanticDistanceByToolId?: Map<string, number>;
  rrfK?: number;
}): RankedTool[] {
  const candidates = input.tools.filter((tool) => baseCapabilityScore(input.call, tool) > 0);
  if (candidates.length === 0) return [];

  const semanticValue = (tool: RegisteredTool): number => {
    const distance = input.semanticDistanceByToolId?.get(tool.id);
    if (typeof distance === 'number') return 1 / (1 + distance);
    return baseCapabilityScore(input.call, tool);
  };
  const capabilityValue = (tool: RegisteredTool): number => baseCapabilityScore(input.call, tool);
  const authValue = (tool: RegisteredTool): number => input.authScoreByToolId?.get(tool.id) ?? 1;
  const healthValue = (tool: RegisteredTool): number =>
    input.healthScoreByServerId?.get(tool.serverId) ?? 1;
  const latencyValue = (tool: RegisteredTool): number => 1 / (1 + Math.max(tool.avgLatencyMs, 1));
  const preferenceValue = (tool: RegisteredTool): number =>
    input.preferenceScoreByToolId?.get(tool.id) ?? 1;

  const semanticRanks = sortAndRank(candidates, semanticValue);
  const capabilityRanks = sortAndRank(candidates, capabilityValue);
  const authRanks = sortAndRank(candidates, authValue);
  const healthRanks = sortAndRank(candidates, healthValue);
  const latencyRanks = sortAndRank(candidates, latencyValue);
  const preferenceRanks = sortAndRank(candidates, preferenceValue);

  const k = input.rrfK ?? 60;
  const maxRrf = 6 / (k + 1);
  const out: RankedTool[] = [];
  for (const tool of candidates) {
    const semanticRank = semanticRanks.get(tool);
    const capabilityRank = capabilityRanks.get(tool);
    const authRank = authRanks.get(tool);
    const healthRank = healthRanks.get(tool);
    const latencyRank = latencyRanks.get(tool);
    const preferenceRank = preferenceRanks.get(tool);
    if (
      !semanticRank ||
      !capabilityRank ||
      !authRank ||
      !healthRank ||
      !latencyRank ||
      !preferenceRank
    ) {
      continue;
    }
    const rawScore = rrfScore(
      [semanticRank, capabilityRank, authRank, healthRank, latencyRank, preferenceRank],
      k,
    );
    const score = rawScore / maxRrf;
    out.push({
      tool,
      score,
      semanticRank,
      capabilityRank,
      authRank,
      healthRank,
      latencyRank,
      preferenceRank,
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}
