import {
  KNOWN_CHANNELS,
  VirtualAction,
  type DataSource,
  type TimeSpec,
  type VirtualCall,
  isVirtualAction,
} from './actions.js';

export class VtiValidationError extends Error {
  public readonly action: string;
  public readonly field: string;

  constructor(action: string, field: string, message: string) {
    super(message);
    this.name = 'VtiValidationError';
    this.action = action;
    this.field = field;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readDataSource(value: unknown): DataSource | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined;
  switch (value.type) {
    case 'file':
      return typeof value.path === 'string' ? { type: 'file', path: value.path } : undefined;
    case 'database':
      return typeof value.name === 'string' ? { type: 'database', name: value.name } : undefined;
    case 'api':
      return typeof value.endpoint === 'string' ? { type: 'api', endpoint: value.endpoint } : undefined;
    case 'memory':
      return typeof value.ref === 'string' ? { type: 'memory', ref: value.ref } : undefined;
    case 'clipboard':
      return { type: 'clipboard' };
    case 'url':
      return typeof value.url === 'string' ? { type: 'url', url: value.url } : undefined;
    case 'custom':
      return typeof value.value === 'string' ? { type: 'custom', value: value.value } : undefined;
    default:
      return undefined;
  }
}

function readTimeSpec(value: unknown): TimeSpec | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined;
  switch (value.type) {
    case 'absolute':
      return typeof value.iso === 'string' ? { type: 'absolute', iso: value.iso } : undefined;
    case 'relative':
      return typeof value.expr === 'string' ? { type: 'relative', expr: value.expr } : undefined;
    case 'cron':
      return typeof value.expr === 'string' ? { type: 'cron', expr: value.expr } : undefined;
    case 'recurring':
      if (typeof value.interval !== 'string') return undefined;
      return typeof value.until === 'string'
        ? { type: 'recurring', interval: value.interval, until: value.until }
        : { type: 'recurring', interval: value.interval };
    default:
      return undefined;
  }
}

function readVia(value: unknown): VirtualCall['via'] {
  if (typeof value === 'string') return value as VirtualCall['via'];
  if (!isRecord(value) || typeof value.custom !== 'string') return undefined;
  return { custom: value.custom };
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

export function parseVirtualCall(input: unknown): VirtualCall {
  if (!isRecord(input)) {
    throw new VtiValidationError('unknown', 'call', 'virtual call must be an object');
  }
  if (!isVirtualAction(input.action)) {
    throw new VtiValidationError(String(input.action ?? 'unknown'), 'action', 'unknown virtual action');
  }
  const call: VirtualCall = {
    action: input.action,
    target: asString(input.target),
    via: readVia(input.via),
    content: asString(input.content),
    source: readDataSource(input.source),
    destination: readDataSource(input.destination),
    operation: asString(input.operation),
    when: readTimeSpec(input.when),
    query: asString(input.query),
    condition: asString(input.condition),
    opts: isRecord(input.opts) ? input.opts : undefined,
    context: isRecord(input.context)
      ? {
          sessionId: asString(input.context.sessionId) ?? 'unknown-session',
          userId: asString(input.context.userId) ?? 'unknown-user',
          predictedActions: Array.isArray(input.context.predictedActions)
            ? input.context.predictedActions.filter((item): item is VirtualAction => isVirtualAction(item))
            : undefined,
          timestamp: typeof input.context.timestamp === 'number' ? input.context.timestamp : Date.now(),
        }
      : undefined,
  };
  validateVirtualCall(call);
  return call;
}

export function validateVirtualCall(call: VirtualCall): void {
  switch (call.action) {
    case VirtualAction.Send:
      if (!call.content) throw new VtiValidationError('send', 'content', 'send requires content');
      break;
    case VirtualAction.Fetch:
      if (!call.source && !call.target) {
        throw new VtiValidationError('fetch', 'source|target', 'fetch requires source or target');
      }
      break;
    case VirtualAction.Store:
      if (!call.content && !call.source) {
        throw new VtiValidationError('store', 'content|source', 'store requires content or source');
      }
      break;
    case VirtualAction.Schedule:
      if (!call.when) throw new VtiValidationError('schedule', 'when', 'schedule requires when');
      break;
    case VirtualAction.Search:
      if (!call.query && !call.content) throw new VtiValidationError('search', 'query', 'search requires query');
      break;
    case VirtualAction.Transform:
      if (!call.source && !call.target) {
        throw new VtiValidationError('transform', 'source', 'transform requires source');
      }
      if (!call.operation) {
        throw new VtiValidationError('transform', 'operation', 'transform requires operation');
      }
      break;
    case VirtualAction.Monitor:
      if (!call.source && !call.target) {
        throw new VtiValidationError('monitor', 'source', 'monitor requires source');
      }
      if (!call.condition) {
        throw new VtiValidationError('monitor', 'condition', 'monitor requires condition');
      }
      break;
    default:
      throw new VtiValidationError(String(call.action), 'action', 'unknown virtual action');
  }
  if (typeof call.via === 'string' && !KNOWN_CHANNELS.includes(call.via)) {
    throw new VtiValidationError(String(call.action), 'via', `unknown channel: ${call.via}`);
  }
  if (call.opts && jsonDepth(call.opts) > 3) {
    throw new VtiValidationError(String(call.action), 'opts', 'opts nesting depth exceeds 3');
  }
}

export function jsonDepth(obj: unknown, current = 0): number {
  if (current > 3) return current;
  if (!isRecord(obj) && !Array.isArray(obj)) return current;
  const values = Array.isArray(obj) ? obj : Object.values(obj);
  if (values.length === 0) return current + 1;
  let max = current;
  for (const value of values) {
    const depth = jsonDepth(value, current + 1);
    if (depth > max) max = depth;
  }
  return max;
}
