import { describe, expect, it } from 'vitest';

import {
  StandaloneEntityResolver,
  extractEntityReferences,
  isAmbiguous,
  type EntityResolver,
} from '../../src/mmu/entity.js';
import { VirtualAction } from '../../src/vti/actions.js';

describe('MMU entity resolution', () => {
  it('resolves known entities in standalone mode', async () => {
    const resolver = new StandaloneEntityResolver([
      { id: 'e1', type: 'person', aliases: ['Alice', 'A.'], attributes: { email: 'alice@example.com' } },
    ]);
    const result = await resolver.resolve('alice');
    expect(result[0].entityId).toBe('e1');
  });

  it('returns passthrough for unknown entities', async () => {
    const resolver = new StandaloneEntityResolver([]);
    const result = await resolver.resolve('missing');
    expect(result[0].attributes.raw).toBe('missing');
  });

  it('extracts refs and detects ambiguity', () => {
    const refs = extractEntityReferences({
      action: VirtualAction.Send,
      target: 'Alice',
      content: 'notify @bob and @carol',
    });
    expect(refs).toContain('Alice');
    expect(refs).toContain('@bob');
    expect(
      isAmbiguous([
        { originalRef: 'x', attributes: {}, confidence: 0.8 },
        { originalRef: 'x', attributes: {}, confidence: 0.7 },
      ]),
    ).toBe(true);
  });

  it('supports OpenClaw resolver interface contract', async () => {
    const resolver: EntityResolver = {
      async resolve(reference) {
        return [{ originalRef: reference, entityId: 'kuzu-1', entityType: 'person', attributes: {}, confidence: 1 }];
      },
    };
    const out = await resolver.resolve('Bob');
    expect(out[0].entityId).toBe('kuzu-1');
  });
});

