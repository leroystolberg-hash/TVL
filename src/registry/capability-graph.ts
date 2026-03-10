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
  const actionMatch = tool.mappedActions.includes(call.action) ? 1 : 0;
  const channelMatch = hasChannel(call, tool) ? 1 : 0;
  return actionMatch * 0.8 + channelMatch * 0.2;
}

export function rankCapabilityCandidates(input: {
  call: VirtualCall;
  tools: RegisteredTool[];
  authScoreByToolId?: Map<string, number>;
  healthScoreByServerId?: Map<string, number>;
  preferenceScoreByToolId?: Map<string, number>;
}): RankedTool[] {
  const out: RankedTool[] = [];
  for (const tool of input.tools) {
    const capabilityRank = baseCapabilityScore(input.call, tool);
    if (capabilityRank <= 0) continue;
    const semanticRank = capabilityRank;
    const authRank = input.authScoreByToolId?.get(tool.id) ?? 1;
    const healthRank = input.healthScoreByServerId?.get(tool.serverId) ?? 1;
    const latencyRank = 1 / (1 + Math.max(tool.avgLatencyMs, 1));
    const preferenceRank = input.preferenceScoreByToolId?.get(tool.id) ?? 1;
    const score = (semanticRank + capabilityRank + authRank + healthRank + latencyRank + preferenceRank) / 6;
    out.push({ tool, score, semanticRank, capabilityRank, authRank, healthRank, latencyRank, preferenceRank });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

