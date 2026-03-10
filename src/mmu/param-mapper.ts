import type { ParamExpression } from '../tlb/entry.js';
import type { RegisteredTool } from '../types.js';
import type { VirtualCall } from '../vti/actions.js';
import type { ResolvedEntity } from './entity.js';

export class MappingError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'MappingError';
    this.context = context;
  }
}

function readPath(value: unknown, path: string): unknown {
  const segments = path.split('.');
  let current: unknown = value;
  for (const segment of segments) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function evalExpression(
  expr: ParamExpression,
  input: { call: VirtualCall; entity?: ResolvedEntity; opts?: Record<string, unknown> },
): unknown {
  switch (expr.type) {
    case 'vti_field':
      return (input.call as unknown as Record<string, unknown>)[expr.field];
    case 'entity_field':
      return input.entity ? readPath(input.entity.attributes, expr.path) : undefined;
    case 'literal':
      return expr.value;
    case 'opts_field':
      return input.opts?.[expr.field];
    case 'composite': {
      const values = expr.args.map((arg) => evalExpression(arg, input));
      if (expr.op === 'concat') return values.filter((item) => item !== undefined).join('');
      if (expr.op === 'coalesce') return values.find((item) => item !== undefined);
      if (expr.op === 'default') return values[0] ?? values[1];
      return undefined;
    }
    default:
      return undefined;
  }
}

function requiredParams(schema: Record<string, unknown>): string[] {
  const required = schema.required;
  if (!Array.isArray(required)) return [];
  return required.filter((item): item is string => typeof item === 'string');
}

export function mapParametersDeterministic(input: {
  call: VirtualCall;
  tool: RegisteredTool;
  entities: ResolvedEntity[];
}): { concrete: Record<string, unknown>; missingRequired: string[] } {
  const entity = input.entities[0];
  const concrete: Record<string, unknown> = {};
  for (const [param, expr] of Object.entries(input.tool.paramTemplate)) {
    const value = evalExpression(expr, { call: input.call, entity, opts: input.call.opts });
    if (value !== undefined) concrete[param] = value;
  }
  const missingRequired = requiredParams(input.tool.inputSchema).filter((param) => concrete[param] === undefined);
  return { concrete, missingRequired };
}
