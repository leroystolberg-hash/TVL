import { type VirtualCall } from './actions.js';

function normalizeString(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeRecord(value: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!value) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') {
      out[key] = item.trim();
      continue;
    }
    if (Array.isArray(item)) {
      out[key] = item.map((entry) => (typeof entry === 'string' ? entry.trim() : entry));
      continue;
    }
    out[key] = item;
  }
  return out;
}

export function normalizeVirtualCall(call: VirtualCall): VirtualCall {
  return {
    ...call,
    target: normalizeString(call.target),
    content: normalizeString(call.content),
    operation: normalizeString(call.operation),
    query: normalizeString(call.query),
    condition: normalizeString(call.condition),
    opts: normalizeRecord(call.opts),
  };
}

