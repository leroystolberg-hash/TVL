import type { VirtualAction } from '../vti/actions.js';

export interface TlbKey {
  action: VirtualAction;
  channel?: string;
  sourceType?: string;
  operation?: string;
}

export function tlbKeyHash(key: TlbKey): string {
  return `${key.action}:${key.channel ?? ''}:${key.sourceType ?? ''}:${key.operation ?? ''}`;
}

export type ParamExpression =
  | { type: 'vti_field'; field: string }
  | { type: 'entity_field'; path: string }
  | { type: 'literal'; value: unknown }
  | { type: 'opts_field'; field: string }
  | { type: 'composite'; op: 'concat' | 'coalesce' | 'default'; args: ParamExpression[] };

export interface TlbEntry {
  key: TlbKey;
  toolId: string;
  serverId: string;
  paramTemplate: Record<string, ParamExpression>;
  hitCount: number;
  missCount: number;
  lastUsed: number;
  createdAt: number;
  avgLatencyMs: number;
  successRate: number;
}

