import { describe, expect, it } from 'vitest';

import { buildClarifyRequired, EscalationTracker } from '../../src/mmu/escalation.js';

describe('MMU escalation', () => {
  it('increments escalation counts and excludes noisy tools', () => {
    const tracker = new EscalationTracker();
    expect(tracker.increment('s1', 'tool1')).toBe(1);
    expect(tracker.increment('s1', 'tool1')).toBe(2);
    expect(tracker.increment('s1', 'tool1')).toBe(3);
    expect(tracker.shouldExclude('s1', 'tool1')).toBe(false);
    expect(tracker.increment('s1', 'tool1')).toBe(4);
    expect(tracker.shouldExclude('s1', 'tool1')).toBe(true);
  });

  it('builds clarify payload with defaults and custom values', () => {
    const basic = buildClarifyRequired({ message: 'need params' });
    expect(basic.type).toBe('clarify_required');
    expect(basic.options).toEqual(['Provide missing fields']);

    const custom = buildClarifyRequired({
      message: 'need recipient',
      options: ['retry'],
      schema: { type: 'object' },
      partialParams: { text: 'x' },
      toolId: 'tool.mail',
    });
    expect(custom.question).toBe('need recipient');
    expect(custom.options).toEqual(['retry']);
    expect(custom.toolId).toBe('tool.mail');
  });
});
