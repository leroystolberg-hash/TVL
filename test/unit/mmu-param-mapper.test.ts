import { createServer } from 'node:http';

import { describe, expect, it } from 'vitest';

import { inferMissingParameters } from '../../src/mmu/param-inference.js';
import { mapParametersDeterministic } from '../../src/mmu/param-mapper.js';
import { VirtualAction } from '../../src/vti/actions.js';

describe('MMU parameter mapping', () => {
  it('maps deterministic template fields', () => {
    const result = mapParametersDeterministic({
      call: {
        action: VirtualAction.Send,
        content: 'hello',
        target: 'alice@example.com',
        opts: { priority: 'high' },
      },
      tool: {
        id: 'mock.send',
        name: 'send',
        description: '',
        inputSchema: { type: 'object', required: ['to', 'body', 'priority'] },
        serverId: 's1',
        mappedActions: [VirtualAction.Send],
        mappedChannels: [],
        paramTemplate: {
          to: { type: 'vti_field', field: 'target' },
          body: { type: 'vti_field', field: 'content' },
          priority: { type: 'opts_field', field: 'priority' },
        },
        requiredAuth: [],
        avgLatencyMs: 0,
        successRate: 1,
        callCount: 0,
      },
      entities: [],
    });
    expect(result.concrete.to).toBe('alice@example.com');
    expect(result.missingRequired).toHaveLength(0);
  });

  it('LLM fallback infers missing params', async () => {
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        void body;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ content: JSON.stringify({ missingField: 'inferred' }) }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server_start_failed');
    const endpoint = `http://127.0.0.1:${address.port}`;
    const inferred = await inferMissingParameters({
      endpoint,
      model: 'mock',
      maxTokens: 50,
      timeoutMs: 3000,
      call: { action: VirtualAction.Store, content: 'x' },
      tool: {
        id: 'mock.store',
        name: 'store',
        description: '',
        inputSchema: {},
        serverId: 's1',
        mappedActions: [VirtualAction.Store],
        mappedChannels: [],
        paramTemplate: {},
        requiredAuth: [],
        avgLatencyMs: 0,
        successRate: 1,
        callCount: 0,
      },
      partial: {},
      missing: ['missingField'],
    });
    server.close();
    expect(inferred.missingField).toBe('inferred');
  });

  it('evaluates composite expressions: concat, coalesce, default', () => {
    const mapped = mapParametersDeterministic({
      call: {
        action: VirtualAction.Send,
        content: 'hello',
        target: 'bob',
        opts: {},
      },
      tool: {
        id: 'mock.composite',
        name: 'composite',
        description: '',
        inputSchema: { type: 'object', required: ['title', 'subject', 'format'] },
        serverId: 's1',
        mappedActions: [VirtualAction.Send],
        mappedChannels: [],
        paramTemplate: {
          title: {
            type: 'composite',
            op: 'concat',
            args: [
              { type: 'vti_field', field: 'content' },
              { type: 'literal', value: ' - ' },
              { type: 'vti_field', field: 'target' },
            ],
          },
          subject: {
            type: 'composite',
            op: 'coalesce',
            args: [
              { type: 'opts_field', field: 'subject' },
              { type: 'vti_field', field: 'content' },
            ],
          },
          format: {
            type: 'composite',
            op: 'default',
            args: [
              { type: 'opts_field', field: 'format' },
              { type: 'literal', value: 'text/plain' },
            ],
          },
        },
        requiredAuth: [],
        avgLatencyMs: 0,
        successRate: 1,
        callCount: 0,
      },
      entities: [],
    });
    expect(mapped.concrete.title).toBe('hello - bob');
    expect(mapped.concrete.subject).toBe('hello');
    expect(mapped.concrete.format).toBe('text/plain');

    const mappedWithOpts = mapParametersDeterministic({
      call: {
        action: VirtualAction.Send,
        content: 'hello',
        target: 'bob',
        opts: { subject: 'custom', format: 'text/html' },
      },
      tool: {
        id: 'mock.composite',
        name: 'composite',
        description: '',
        inputSchema: { type: 'object', required: ['subject', 'format'] },
        serverId: 's1',
        mappedActions: [VirtualAction.Send],
        mappedChannels: [],
        paramTemplate: {
          subject: {
            type: 'composite',
            op: 'coalesce',
            args: [
              { type: 'opts_field', field: 'subject' },
              { type: 'vti_field', field: 'content' },
            ],
          },
          format: {
            type: 'composite',
            op: 'default',
            args: [
              { type: 'opts_field', field: 'format' },
              { type: 'literal', value: 'text/plain' },
            ],
          },
        },
        requiredAuth: [],
        avgLatencyMs: 0,
        successRate: 1,
        callCount: 0,
      },
      entities: [],
    });
    expect(mappedWithOpts.concrete.subject).toBe('custom');
    expect(mappedWithOpts.concrete.format).toBe('text/html');
  });
});
