import type { VirtualAction } from '../vti/actions.js';

export interface CompiledChain {
  id: string;
  name?: string;
  triggerEmbedding: Float32Array;
  triggerExamples: string[];
  steps: ChainStep[];
  dataFlow: DataBinding[];
  executionCount: number;
  successCount: number;
  confidence: number;
  avgTotalLatencyMs: number;
  compiledAt: number;
  lastExecuted: number;
}

export interface ChainStep {
  order: number;
  action: VirtualAction;
  channel?: string;
  paramBindings: Record<string, ChainParamSource>;
  cachedToolId?: string;
  cachedServerId?: string;
}

export type ChainParamSource =
  | { type: 'from_original'; field: string }
  | { type: 'from_step'; step: number; field: string }
  | { type: 'literal'; value: unknown };

export interface DataBinding {
  fromStep: number;
  fromField: string;
  toStep: number;
  toParam: string;
}

export function buildChainId(sequence: VirtualAction[]): string {
  return `chain:${sequence.join(':')}`;
}
