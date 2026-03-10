import AjvImport, { type ErrorObject } from 'ajv';

export class ValidationError extends Error {
  public readonly details: string[];
  public readonly retryable: boolean;

  constructor(message: string, details: string[] = [], retryable = false) {
    super(message);
    this.name = 'ValidationError';
    this.details = details;
    this.retryable = retryable;
  }
}

function levenshtein(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function coercePrimitive(value: unknown, type: unknown): unknown {
  if (type === 'number' && typeof value === 'string' && value.trim().length > 0 && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  if (type === 'integer' && typeof value === 'string' && /^-?\d+$/.test(value)) {
    return Number.parseInt(value, 10);
  }
  if (type === 'boolean' && typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;
  }
  return value;
}

export function validateSchema(
  input: Record<string, unknown>,
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const working: Record<string, unknown> = { ...input };
  const properties = schema.properties;
  if (typeof properties === 'object' && properties !== null) {
    for (const [key, rawDef] of Object.entries(properties)) {
      if (typeof rawDef !== 'object' || rawDef === null) continue;
      const def = rawDef as Record<string, unknown>;
      if (working[key] === undefined && def.default !== undefined) working[key] = def.default;
      if (working[key] !== undefined) working[key] = coercePrimitive(working[key], def.type);
      if (working[key] !== undefined && Array.isArray(def.enum) && typeof working[key] === 'string') {
        const enumValues = def.enum.filter((entry): entry is string => typeof entry === 'string');
        if (!enumValues.includes(working[key] as string)) {
          const lowered = (working[key] as string).toLowerCase();
          const candidate = enumValues.find((entry) => levenshtein(entry.toLowerCase(), lowered) <= 2);
          if (candidate) working[key] = candidate;
        }
      }
    }
  }

  type ValidatorFn = ((data: unknown) => boolean) & { errors?: ErrorObject[] | null };
  type AjvLike = { compile(schemaValue: Record<string, unknown>): ValidatorFn };
  type AjvCtor = new (options: { allErrors: boolean; strict: boolean }) => AjvLike;
  const AjvCtorValue = AjvImport as unknown as AjvCtor;
  const ajv = new AjvCtorValue({ allErrors: true, strict: false });
  const validator = ajv.compile(schema);
  const valid = validator(working);
  if (!valid) {
    const details = (validator.errors ?? []).map((error: ErrorObject) =>
      `${error.instancePath || '/'} ${error.message ?? ''}`.trim(),
    );
    throw new ValidationError('schema_validation_failed', details, true);
  }
  return working;
}
