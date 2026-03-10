export interface ClarifyRequired {
  type: 'clarify_required';
  question: string;
  options: string[];
  schema?: Record<string, unknown>;
  partialParams?: Record<string, unknown>;
  toolId?: string;
}

export class EscalationTracker {
  private readonly counts = new Map<string, number>();

  increment(sessionId: string, toolId: string): number {
    const key = `${sessionId}:${toolId}`;
    const next = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, next);
    return next;
  }

  shouldExclude(sessionId: string, toolId: string): boolean {
    return (this.counts.get(`${sessionId}:${toolId}`) ?? 0) > 3;
  }
}

export function buildClarifyRequired(input: {
  message: string;
  options?: string[];
  schema?: Record<string, unknown>;
  partialParams?: Record<string, unknown>;
  toolId?: string;
}): ClarifyRequired {
  return {
    type: 'clarify_required',
    question: input.message,
    options: input.options ?? ['Provide missing fields'],
    schema: input.schema,
    partialParams: input.partialParams,
    toolId: input.toolId,
  };
}

