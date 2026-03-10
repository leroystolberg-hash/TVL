import { describe, expect, it } from 'vitest';

import { ValidationError, validateSchema } from '../../src/mmu/schema-validator.js';

describe('MMU schema validator', () => {
  it('accepts valid input', () => {
    const out = validateSchema(
      { count: 3, enabled: true },
      {
        type: 'object',
        properties: { count: { type: 'number' }, enabled: { type: 'boolean' } },
        required: ['count', 'enabled'],
      },
    );
    expect(out.count).toBe(3);
  });

  it('coerces primitive types and enum fuzzy match', () => {
    const out = validateSchema(
      { count: '42', enabled: 'true', mode: 'hgh' },
      {
        type: 'object',
        properties: {
          count: { type: 'integer' },
          enabled: { type: 'boolean' },
          mode: { type: 'string', enum: ['high', 'low'] },
        },
        required: ['count', 'enabled', 'mode'],
      },
    );
    expect(out.count).toBe(42);
    expect(out.enabled).toBe(true);
    expect(out.mode).toBe('high');
  });

  it('throws clarify-required compatible error when invalid', () => {
    expect(() =>
      validateSchema(
        {},
        { type: 'object', properties: { x: { type: 'string' } }, required: ['x'] },
      ),
    ).toThrow(ValidationError);
  });
});

