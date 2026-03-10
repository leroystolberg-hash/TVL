import { describe, expect, it } from 'vitest';

import type { CompiledChain } from '../../src/compiler/chain.js';
import { executeChain } from '../../src/compiler/executor.js';
import { inferDataFlow } from '../../src/compiler/data-flow.js';
import { VirtualAction, type VirtualCall, type VirtualResult } from '../../src/vti/actions.js';

function successResult(data: unknown): VirtualResult {
  return {
    status: { type: 'success' },
    data,
    meta: {
      resolvedTool: 'tool',
      resolvedServer: 'server',
      resolutionSource: 'mmu_resolve',
      latencyMs: 1,
      tokenCost: 1,
    },
  };
}

function errorResult(code: string, message: string): VirtualResult {
  return {
    status: { type: 'error', code, message, retryable: false },
    data: null,
    meta: {
      resolvedTool: 'tool',
      resolvedServer: 'server',
      resolutionSource: 'mmu_resolve',
      latencyMs: 1,
      tokenCost: 1,
    },
  };
}

describe('Chain data flow and execution', () => {
  it('infers data bindings from prior result values', () => {
    const log = [
      {
        call: {
          action: VirtualAction.Send,
          target: 'alice@example.com',
          content: 'hello',
        } satisfies VirtualCall,
        result: successResult({
          path: '/tmp/generated.txt',
          info: { id: '42' },
        }),
      },
      {
        call: {
          action: VirtualAction.Fetch,
          target: '/tmp/generated.txt',
          opts: { ref: '42' },
        } satisfies VirtualCall,
        result: successResult({ ok: true }),
      },
    ];

    const bindings = inferDataFlow(log);
    expect(bindings).toContainEqual({
      fromStep: 0,
      fromField: 'path',
      toStep: 1,
      toParam: 'target',
    });
    expect(bindings).toContainEqual({
      fromStep: 0,
      fromField: 'info.id',
      toStep: 1,
      toParam: 'opts.ref',
    });
  });

  it('executes chain steps sequentially and propagates step outputs', async () => {
    const chain: CompiledChain = {
      id: 'chain:test',
      triggerEmbedding: new Float32Array(384),
      triggerExamples: ['send -> fetch'],
      steps: [
        {
          order: 0,
          action: VirtualAction.Send,
          channel: 'email',
          paramBindings: {
            target: { type: 'from_original', field: 'target' },
            content: { type: 'from_original', field: 'content' },
          },
        },
        {
          order: 1,
          action: VirtualAction.Fetch,
          paramBindings: {
            target: { type: 'from_step', step: 0, field: 'path' },
          },
        },
      ],
      dataFlow: [],
      executionCount: 0,
      successCount: 0,
      confidence: 1,
      avgTotalLatencyMs: 0,
      compiledAt: Date.now(),
      lastExecuted: Date.now(),
    };

    const calls: VirtualCall[] = [];
    const originalCall: VirtualCall = {
      action: VirtualAction.Send,
      via: 'email',
      target: 'alice@example.com',
      content: 'hello',
      context: { sessionId: 's1', userId: 'u1', timestamp: Date.now() },
    };

    const result = await executeChain(chain, originalCall, async (call) => {
      calls.push(call);
      if (call.action === VirtualAction.Send) {
        return successResult({ path: '/tmp/generated.txt' });
      }
      return successResult({ ok: true });
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.action).toBe(VirtualAction.Send);
    expect(calls[1]?.action).toBe(VirtualAction.Fetch);
    expect(calls[1]?.target).toBe('/tmp/generated.txt');
    expect(result.status.type).toBe('success');
    expect(result.data).toEqual({ ok: true });
  });

  it('fails fast when a chain step returns non-success status', async () => {
    const chain: CompiledChain = {
      id: 'chain:fail-fast',
      triggerEmbedding: new Float32Array(384),
      triggerExamples: ['send -> fetch'],
      steps: [
        {
          order: 0,
          action: VirtualAction.Send,
          paramBindings: {
            target: { type: 'from_original', field: 'target' },
          },
        },
        {
          order: 1,
          action: VirtualAction.Fetch,
          paramBindings: {
            target: { type: 'from_step', step: 0, field: 'path' },
          },
        },
      ],
      dataFlow: [],
      executionCount: 0,
      successCount: 0,
      confidence: 1,
      avgTotalLatencyMs: 0,
      compiledAt: Date.now(),
      lastExecuted: Date.now(),
    };

    const calls: VirtualCall[] = [];
    const originalCall: VirtualCall = {
      action: VirtualAction.Send,
      target: 'bob@example.com',
      context: { sessionId: 's2', userId: 'u2', timestamp: Date.now() },
    };

    const result = await executeChain(chain, originalCall, async (call) => {
      calls.push(call);
      return errorResult('tool_failed', 'mock failure');
    });

    expect(calls).toHaveLength(1);
    expect(result.status.type).toBe('error');
  });

  it('sorts steps by order, applies dataFlow bindings and maps source fields', async () => {
    const chain: CompiledChain = {
      id: 'chain:bindings',
      triggerEmbedding: new Float32Array(384),
      triggerExamples: ['complex'],
      steps: [
        {
          order: 1,
          action: VirtualAction.Fetch,
          paramBindings: {
            target: { type: 'from_step', step: 0, field: 'payload.path' },
            via: { type: 'literal', value: 'api' },
            query: { type: 'from_original', field: 'query' },
            condition: { type: 'from_original', field: 'condition' },
            operation: { type: 'from_original', field: 'operation' },
            'opts.subject': { type: 'from_original', field: 'opts.subject' },
            'opts.source': { type: 'from_original', field: 'source' },
            'opts.destination': { type: 'from_original', field: 'destination' },
            'opts.when': { type: 'from_original', field: 'when' },
            'opts.all': { type: 'from_original', field: 'opts' },
            custom: { type: 'literal', value: 'x' },
          },
        },
        {
          order: 0,
          action: VirtualAction.Send,
          channel: 'email',
          paramBindings: {
            target: { type: 'from_original', field: 'target' },
            content: { type: 'from_original', field: 'content' },
          },
        },
      ],
      dataFlow: [
        {
          fromStep: 0,
          fromField: 'payload.id',
          toStep: 1,
          toParam: 'opts.ref',
        },
      ],
      executionCount: 0,
      successCount: 0,
      confidence: 1,
      avgTotalLatencyMs: 0,
      compiledAt: Date.now(),
      lastExecuted: Date.now(),
    };

    const originalCall: VirtualCall = {
      action: VirtualAction.Send,
      target: 'alice@example.com',
      content: 'hello',
      query: 'recent',
      condition: 'ok',
      operation: 'read',
      source: { type: 'memory', ref: 'src' },
      destination: { type: 'memory', ref: 'dst' },
      when: { type: 'relative', expr: 'in 1 minute' },
      opts: { subject: 'hi' },
      context: { sessionId: 's3', userId: 'u3', timestamp: Date.now() },
    };
    const calls: VirtualCall[] = [];

    const result = await executeChain(chain, originalCall, async (call) => {
      calls.push(call);
      if (call.action === VirtualAction.Send) {
        return successResult({ payload: { path: '/tmp/file.txt', id: 'id-1' } });
      }
      return successResult({ ok: true });
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.action).toBe(VirtualAction.Send);
    expect(calls[0]?.via).toBe('email');
    expect(calls[1]?.action).toBe(VirtualAction.Fetch);
    expect(calls[1]?.target).toBe('/tmp/file.txt');
    expect(calls[1]?.query).toBe('recent');
    expect(calls[1]?.condition).toBe('ok');
    expect(calls[1]?.operation).toBe('read');
    expect(calls[1]?.via).toBe('api');
    expect(calls[1]?.opts).toMatchObject({
      subject: 'hi',
      ref: 'id-1',
      source: { type: 'memory', ref: 'src' },
      destination: { type: 'memory', ref: 'dst' },
      when: { type: 'relative', expr: 'in 1 minute' },
      all: { subject: 'hi' },
      custom: 'x',
    });
    expect(result.status.type).toBe('success');
  });

  it('throws for chain without executable steps', async () => {
    const chain: CompiledChain = {
      id: 'chain:empty',
      triggerEmbedding: new Float32Array(384),
      triggerExamples: ['none'],
      steps: [],
      dataFlow: [],
      executionCount: 0,
      successCount: 0,
      confidence: 1,
      avgTotalLatencyMs: 0,
      compiledAt: Date.now(),
      lastExecuted: Date.now(),
    };
    const originalCall: VirtualCall = {
      action: VirtualAction.Send,
      context: { sessionId: 's4', userId: 'u4', timestamp: Date.now() },
    };
    await expect(executeChain(chain, originalCall, async () => successResult({ ok: true }))).rejects.toThrow(
      'has no executable steps',
    );
  });

  it('infers data flow for primitive roots, arrays and empty objects', () => {
    const bindings = inferDataFlow([
      {
        call: {
          action: VirtualAction.Send,
          target: 'x',
        },
        result: successResult('token-123'),
      },
      {
        call: {
          action: VirtualAction.Fetch,
          target: 'token-123',
          opts: { empty: {}, arr: [] },
        },
        result: successResult({ empty: {}, arr: [] }),
      },
      {
        call: {
          action: VirtualAction.Store,
          opts: { empty: {}, arr: [] },
        },
        result: successResult({ ok: true }),
      },
    ]);

    expect(bindings).toContainEqual({
      fromStep: 0,
      fromField: '$',
      toStep: 1,
      toParam: 'target',
    });
    expect(bindings).toContainEqual({
      fromStep: 1,
      fromField: 'empty',
      toStep: 2,
      toParam: 'opts.empty',
    });
    expect(bindings).toContainEqual({
      fromStep: 1,
      fromField: 'arr',
      toStep: 2,
      toParam: 'opts.arr',
    });
  });

  it('does not infer bindings when values differ', () => {
    const bindings = inferDataFlow([
      {
        call: { action: VirtualAction.Send, target: 'alice' },
        result: successResult({ path: '/tmp/a' }),
      },
      {
        call: { action: VirtualAction.Fetch, target: '/tmp/b', opts: { ref: 'xyz' } },
        result: successResult({ ok: true }),
      },
    ]);
    expect(bindings).toHaveLength(0);
  });
});
