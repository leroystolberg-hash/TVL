export enum VirtualAction {
  Send = 'send',
  Fetch = 'fetch',
  Store = 'store',
  Schedule = 'schedule',
  Search = 'search',
  Transform = 'transform',
  Monitor = 'monitor',
}

export type Channel =
  | 'email'
  | 'slack'
  | 'telegram'
  | 'sms'
  | 'webhook'
  | 'api'
  | 'file'
  | 'database'
  | 'git'
  | 'terminal'
  | 'browser'
  | 'calendar'
  | { custom: string };

export const KNOWN_CHANNELS: readonly string[] = [
  'email',
  'slack',
  'telegram',
  'sms',
  'webhook',
  'api',
  'file',
  'database',
  'git',
  'terminal',
  'browser',
  'calendar',
];

export type DataSource =
  | { type: 'file'; path: string }
  | { type: 'database'; name: string }
  | { type: 'api'; endpoint: string }
  | { type: 'memory'; ref: string }
  | { type: 'clipboard' }
  | { type: 'url'; url: string }
  | { type: 'custom'; value: string };

export type TimeSpec =
  | { type: 'absolute'; iso: string }
  | { type: 'relative'; expr: string }
  | { type: 'cron'; expr: string }
  | { type: 'recurring'; interval: string; until?: string };

export interface CallContext {
  sessionId: string;
  userId: string;
  predictedActions?: VirtualAction[];
  timestamp: number;
}

export interface VirtualCall {
  action: VirtualAction;
  target?: string;
  via?: Channel;
  content?: string;
  source?: DataSource;
  destination?: DataSource;
  operation?: string;
  when?: TimeSpec;
  query?: string;
  condition?: string;
  opts?: Record<string, unknown>;
  context?: CallContext;
}

export type ResultStatus =
  | { type: 'success' }
  | { type: 'partial_success'; details: string }
  | { type: 'auth_required'; authUrl: string; provider: string }
  | { type: 'clarify_required'; question: string; options: string[] }
  | { type: 'error'; code: string; message: string; retryable: boolean };

export interface ExecutionMeta {
  resolvedTool: string;
  resolvedServer: string;
  resolutionSource: 'tlb_hit' | 'mmu_resolve' | 'compiled_chain';
  latencyMs: number;
  tokenCost: number;
}

export interface VirtualResult {
  status: ResultStatus;
  data?: unknown;
  summary?: string;
  meta: ExecutionMeta;
}

export function isVirtualAction(value: unknown): value is VirtualAction {
  return typeof value === 'string' && Object.values<string>(VirtualAction).includes(value);
}

