import type { DataBinding } from './chain.js';
import type { VirtualCall, VirtualResult } from '../vti/actions.js';

interface ExecutionEntry {
  call: VirtualCall;
  result: VirtualResult;
}

interface FieldValue {
  path: string;
  value: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) {
      if (!deepEqual(left[i], right[i])) return false;
    }
    return true;
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    for (const key of leftKeys) {
      if (!rightKeys.includes(key)) return false;
      if (!deepEqual(left[key], right[key])) return false;
    }
    return true;
  }
  return false;
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (typeof left === 'string' && typeof right === 'string') return left === right;
  if (isRecord(left) && isRecord(right)) return deepEqual(left, right);
  if (Array.isArray(left) && Array.isArray(right)) return deepEqual(left, right);
  return Object.is(left, right);
}

function collectValues(input: unknown, prefix = ''): FieldValue[] {
  if (!isRecord(input) && !Array.isArray(input)) {
    return [{ path: prefix || '$', value: input }];
  }
  if (Array.isArray(input)) {
    const out: FieldValue[] = [];
    input.forEach((value, index) => {
      const childPrefix = prefix ? `${prefix}.${index}` : `${index}`;
      out.push(...collectValues(value, childPrefix));
    });
    if (out.length === 0) {
      out.push({ path: prefix || '$', value: input });
    }
    return out;
  }
  const out: FieldValue[] = [];
  for (const [key, value] of Object.entries(input)) {
    const childPrefix = prefix ? `${prefix}.${key}` : key;
    out.push(...collectValues(value, childPrefix));
  }
  if (out.length === 0) {
    out.push({ path: prefix || '$', value: input });
  }
  return out;
}

function collectCallFields(call: VirtualCall): FieldValue[] {
  const out: FieldValue[] = [];
  if (call.target !== undefined) out.push({ path: 'target', value: call.target });
  if (call.content !== undefined) out.push({ path: 'content', value: call.content });
  if (call.opts !== undefined) out.push(...collectValues(call.opts, 'opts'));
  return out;
}

function collectResultFields(result: VirtualResult): FieldValue[] {
  return collectValues(result.data);
}

export function inferDataFlow(executionLog: ExecutionEntry[]): DataBinding[] {
  const seen = new Set<string>();
  const bindings: DataBinding[] = [];

  for (let fromStep = 0; fromStep < executionLog.length; fromStep += 1) {
    const resultFields = collectResultFields(executionLog[fromStep].result);
    for (let toStep = fromStep + 1; toStep < executionLog.length; toStep += 1) {
      const callFields = collectCallFields(executionLog[toStep].call);
      for (const resultField of resultFields) {
        for (const callField of callFields) {
          if (!valuesEqual(resultField.value, callField.value)) continue;
          const key = `${fromStep}|${resultField.path}|${toStep}|${callField.path}`;
          if (seen.has(key)) continue;
          seen.add(key);
          bindings.push({
            fromStep,
            fromField: resultField.path,
            toStep,
            toParam: callField.path,
          });
        }
      }
    }
  }

  return bindings;
}
