import { describe, expect, it } from 'vitest';

import { VirtualAction } from '../../src/vti/actions.js';
import { VtiValidationError, parseVirtualCall, validateVirtualCall } from '../../src/vti/parser.js';

describe('VTI parser', () => {
  it('parses valid send call', () => {
    const call = parseVirtualCall({
      action: 'send',
      via: 'email',
      target: 'alice@example.com',
      content: 'hello',
    });
    expect(call.action).toBe(VirtualAction.Send);
    expect(call.content).toBe('hello');
  });

  it('fails on missing required fields', () => {
    expect(() => validateVirtualCall({ action: VirtualAction.Schedule })).toThrow(VtiValidationError);
    expect(() => validateVirtualCall({ action: VirtualAction.Transform, source: { type: 'memory', ref: 'x' } })).toThrow(
      VtiValidationError,
    );
  });

  it('fails unknown action', () => {
    expect(() => parseVirtualCall({ action: 'boom' })).toThrow('unknown virtual action');
  });

  it('fails when opts depth exceeds 3', () => {
    expect(() =>
      validateVirtualCall({
        action: VirtualAction.Search,
        query: 'x',
        opts: { a: { b: { c: { d: 1 } } } },
      }),
    ).toThrow('opts nesting depth exceeds 3');
  });

  it('fails unknown channels and allows custom channels', () => {
    expect(() =>
      validateVirtualCall({
        action: VirtualAction.Send,
        content: 'x',
        via: 'unknown-channel',
      }),
    ).toThrow('unknown channel');
    expect(() =>
      validateVirtualCall({
        action: VirtualAction.Send,
        content: 'x',
        via: { custom: 'my-channel' },
      }),
    ).not.toThrow();
  });
});

