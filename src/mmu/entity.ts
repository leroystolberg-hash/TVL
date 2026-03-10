import type { CallContext, VirtualCall } from '../vti/actions.js';

export interface ResolvedEntity {
  originalRef: string;
  entityId?: string;
  entityType?: string;
  attributes: Record<string, unknown>;
  confidence: number;
}

export interface EntityResolver {
  resolve(reference: string, context?: CallContext): Promise<ResolvedEntity[]>;
}

export class EntityError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'EntityError';
    this.context = context;
  }
}

export class StandaloneEntityResolver implements EntityResolver {
  private readonly entities: Array<{ id: string; type: string; aliases: string[]; attributes: Record<string, unknown> }>;

  constructor(
    entities: Array<{ id: string; type: string; aliases: string[]; attributes: Record<string, unknown> }> = [],
  ) {
    this.entities = entities;
  }

  async resolve(reference: string): Promise<ResolvedEntity[]> {
    const needle = reference.toLowerCase();
    const matches = this.entities
      .filter((entity) => entity.aliases.some((alias) => alias.toLowerCase().includes(needle)))
      .map((entity) => ({
        originalRef: reference,
        entityId: entity.id,
        entityType: entity.type,
        attributes: entity.attributes,
        confidence: 0.9,
      }));
    if (matches.length > 0) return matches;
    return [{ originalRef: reference, attributes: { raw: reference }, confidence: 0.2 }];
  }
}

export function extractEntityReferences(call: VirtualCall): string[] {
  const refs: string[] = [];
  if (call.target) refs.push(call.target);
  if (call.content) {
    const matches = call.content.match(/@[\w.-]+/g) ?? [];
    refs.push(...matches);
  }
  return [...new Set(refs)];
}

export function isAmbiguous(entities: ResolvedEntity[]): boolean {
  if (entities.length < 2) return false;
  const sorted = [...entities].sort((a, b) => b.confidence - a.confidence);
  return sorted[0].confidence - sorted[1].confidence <= 0.3;
}

