import type { ChainParamSource, ChainStep, CompiledChain } from './chain.js';
import type { VirtualCall, VirtualResult } from '../vti/actions.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getByPath(root: unknown, path: string): unknown {
  if (!path) return undefined;
  const parts = path.split('.');
  let current: unknown = root;
  for (const part of parts) {
    if (isRecord(current)) {
      current = current[part];
      continue;
    }
    if (Array.isArray(current)) {
      const index = Number.parseInt(part, 10);
      if (Number.isNaN(index)) return undefined;
      current = current[index];
      continue;
    }
    return undefined;
  }
  return current;
}

function setByPath(root: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let current: Record<string, unknown> = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    const existing = current[part];
    if (!isRecord(existing)) {
      const next: Record<string, unknown> = {};
      current[part] = next;
      current = next;
    } else {
      current = existing;
    }
  }
  current[parts[parts.length - 1]] = value;
}

function writeCallValue(call: VirtualCall, paramPath: string, value: unknown): void {
  if (paramPath === 'target') call.target = typeof value === 'string' ? value : undefined;
  else if (paramPath === 'content') call.content = typeof value === 'string' ? value : undefined;
  else if (paramPath === 'query') call.query = typeof value === 'string' ? value : undefined;
  else if (paramPath === 'condition') call.condition = typeof value === 'string' ? value : undefined;
  else if (paramPath === 'operation') call.operation = typeof value === 'string' ? value : undefined;
  else if (paramPath === 'via') call.via = value as VirtualCall['via'];
  else if (paramPath.startsWith('opts.')) {
    const opts = isRecord(call.opts) ? { ...call.opts } : {};
    setByPath(opts, paramPath.slice('opts.'.length), value);
    call.opts = opts;
  } else {
    const opts = isRecord(call.opts) ? { ...call.opts } : {};
    setByPath(opts, paramPath, value);
    call.opts = opts;
  }
}

function readFromOriginal(call: VirtualCall, field: string): unknown {
  if (field === 'target') return call.target;
  if (field === 'content') return call.content;
  if (field === 'query') return call.query;
  if (field === 'condition') return call.condition;
  if (field === 'operation') return call.operation;
  if (field === 'via') return call.via;
  if (field === 'source') return call.source;
  if (field === 'destination') return call.destination;
  if (field === 'when') return call.when;
  if (field === 'opts') return call.opts;
  if (field.startsWith('opts.')) return getByPath(call.opts, field.slice('opts.'.length));
  return getByPath(call as unknown, field);
}

function readFromStepResult(result: VirtualResult | undefined, field: string): unknown {
  if (!result) return undefined;
  if (field === '$') return result.data;
  return getByPath(result.data, field);
}

function evaluateSource(
  source: ChainParamSource,
  originalCall: VirtualCall,
  priorResults: VirtualResult[],
): unknown {
  if (source.type === 'literal') return source.value;
  if (source.type === 'from_original') return readFromOriginal(originalCall, source.field);
  return readFromStepResult(priorResults[source.step], source.field);
}

function buildStepCall(
  step: ChainStep,
  originalCall: VirtualCall,
  priorResults: VirtualResult[],
  chain: CompiledChain,
): VirtualCall {
  const baseCall: VirtualCall =
    step.order === 0
      ? { ...originalCall, action: step.action }
      : { action: step.action, context: originalCall.context };

  if (step.channel && baseCall.via === undefined) {
    baseCall.via = step.channel as VirtualCall['via'];
  }

  for (const [targetParam, source] of Object.entries(step.paramBindings)) {
    const value = evaluateSource(source, originalCall, priorResults);
    if (value !== undefined) {
      writeCallValue(baseCall, targetParam, value);
    }
  }

  for (const binding of chain.dataFlow) {
    if (binding.toStep !== step.order) continue;
    const value = readFromStepResult(priorResults[binding.fromStep], binding.fromField);
    if (value !== undefined) {
      writeCallValue(baseCall, binding.toParam, value);
    }
  }

  return baseCall;
}

export async function executeChain(
  chain: CompiledChain,
  originalCall: VirtualCall,
  executeSingleStep: (call: VirtualCall) => Promise<VirtualResult>,
): Promise<VirtualResult> {
  const orderedSteps = [...chain.steps].sort((left, right) => left.order - right.order);
  const results: VirtualResult[] = [];
  for (const step of orderedSteps) {
    const stepCall = buildStepCall(step, originalCall, results, chain);
    const result = await executeSingleStep(stepCall);
    if (result.status.type !== 'success') return result;
    results.push(result);
  }
  const last = results.at(-1);
  if (!last) {
    throw new Error(`Compiled chain ${chain.id} has no executable steps`);
  }
  return last;
}
