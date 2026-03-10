import { describe, expect, it } from 'vitest';

import { rankCapabilityCandidates } from '../../src/registry/capability-graph.js';
import type { RegisteredTool } from '../../src/types.js';
import { VirtualAction } from '../../src/vti/actions.js';

function tool(id: string, avgLatencyMs: number): RegisteredTool {
  return {
    id,
    name: id,
    description: id,
    inputSchema: { type: 'object' },
    serverId: `server-${id}`,
    mappedActions: [VirtualAction.Send],
    mappedChannels: ['email'],
    paramTemplate: {},
    requiredAuth: [],
    avgLatencyMs,
    successRate: 1,
    callCount: 0,
  };
}

describe('Capability graph ranking', () => {
  it('uses RRF across six signals', () => {
    const tools = [
      tool('t1', 400),
      tool('t2', 50),
      tool('t3', 10),
      tool('t4', 120),
      tool('t5', 180),
    ];

    const ranked = rankCapabilityCandidates({
      call: { action: VirtualAction.Send, via: 'email', content: 'hello' },
      tools,
      semanticDistanceByToolId: new Map([
        ['t1', 0.01],
        ['t2', 0.22],
        ['t3', 0.15],
        ['t4', 0.41],
        ['t5', 0.52],
      ]),
      authScoreByToolId: new Map([
        ['t1', 0.1],
        ['t2', 0.85],
        ['t3', 1],
        ['t4', 0.3],
        ['t5', 0.2],
      ]),
      healthScoreByServerId: new Map([
        ['server-t1', 0.2],
        ['server-t2', 0.9],
        ['server-t3', 1],
        ['server-t4', 0.4],
        ['server-t5', 0.3],
      ]),
      preferenceScoreByToolId: new Map([
        ['t1', 0.1],
        ['t2', 0.8],
        ['t3', 1],
        ['t4', 0.5],
        ['t5', 0.3],
      ]),
    });

    expect(ranked).toHaveLength(5);
    expect(ranked[0]?.tool.id).toBe('t3');
    expect(ranked[1]?.tool.id).toBe('t2');
    expect(ranked[0]?.score).toBeGreaterThan(ranked[1]?.score ?? 0);
  });

  it('filters out tools that do not match action/channel capability', () => {
    const valid = tool('valid', 10);
    const wrongChannel: RegisteredTool = { ...tool('wrong-channel', 5), mappedChannels: ['slack'] };
    const wrongAction: RegisteredTool = { ...tool('wrong-action', 5), mappedActions: [VirtualAction.Fetch] };

    const ranked = rankCapabilityCandidates({
      call: { action: VirtualAction.Send, via: 'email', content: 'ping' },
      tools: [valid, wrongChannel, wrongAction],
    });

    expect(ranked.map((item) => item.tool.id)).toEqual(['valid']);
  });
});
