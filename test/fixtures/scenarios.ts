import { VirtualAction, type VirtualCall } from '../../src/vti/actions.js';

export const scenarios: Record<string, VirtualCall> = {
  sendEmail: {
    action: VirtualAction.Send,
    via: 'email',
    target: 'alice@example.com',
    content: 'hello',
  },
  fetchMemory: {
    action: VirtualAction.Fetch,
    source: { type: 'memory', ref: 'alpha' },
  },
  transformData: {
    action: VirtualAction.Transform,
    source: { type: 'memory', ref: 'alpha' },
    operation: 'identity',
  },
};

