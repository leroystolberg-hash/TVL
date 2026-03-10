import { describe, expect, it } from 'vitest';

import { normalizeVirtualCall } from '../../src/vti/normalizer.js';
import { jsonDepth, parseVirtualCall } from '../../src/vti/parser.js';
import { VirtualAction } from '../../src/vti/actions.js';

describe('VTI normalizer and parser coverage', () => {
  it('normalizes trimmed fields and option payloads', () => {
    const normalized = normalizeVirtualCall({
      action: VirtualAction.Send,
      target: '  user@example.com  ',
      content: '  hello  ',
      operation: '  op  ',
      query: '   ',
      condition: '  changed  ',
      opts: {
        text: '  value  ',
        arr: ['  a  ', 1],
      },
    });
    expect(normalized.target).toBe('user@example.com');
    expect(normalized.content).toBe('hello');
    expect(normalized.operation).toBe('op');
    expect(normalized.query).toBeUndefined();
    expect(normalized.condition).toBe('changed');
    expect(normalized.opts).toEqual({ text: 'value', arr: ['a', 1] });
  });

  it('parses rich call shapes and filters invalid predicted actions', () => {
    const call = parseVirtualCall({
      action: 'schedule',
      content: 'hello',
      via: { custom: 'internal' },
      source: { type: 'url', url: 'https://example.com' },
      destination: { type: 'memory', ref: 'x' },
      when: { type: 'recurring', interval: '1h', until: 'tomorrow' },
      opts: { a: 1 },
      context: {
        sessionId: 's1',
        userId: 'u1',
        predictedActions: ['send', 'bad'],
        timestamp: 123,
      },
    });
    expect(call.via).toEqual({ custom: 'internal' });
    expect(call.source?.type).toBe('url');
    expect(call.destination?.type).toBe('memory');
    expect(call.when?.type).toBe('recurring');
    expect(call.context?.predictedActions).toEqual([VirtualAction.Send]);
  });

  it('computes JSON depth for objects and arrays', () => {
    expect(jsonDepth(1)).toBe(0);
    expect(jsonDepth({})).toBe(1);
    expect(jsonDepth({ a: { b: [1, 2] } })).toBe(3);
  });
});
