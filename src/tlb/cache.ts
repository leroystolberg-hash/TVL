import { type TlbEntry, type TlbKey, tlbKeyHash } from './entry.js';

export class TlbError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'TlbError';
    this.context = context;
  }
}

export class ToolTLB {
  private entries: Map<string, TlbEntry> = new Map();
  private readonly capacity: number;
  private readonly pinThreshold: number;
  private readonly staleThreshold: number;
  private hits = 0;
  private misses = 0;

  constructor(opts?: { capacity?: number; pinThreshold?: number; staleThreshold?: number }) {
    this.capacity = opts?.capacity ?? 512;
    this.pinThreshold = opts?.pinThreshold ?? 100;
    this.staleThreshold = opts?.staleThreshold ?? 0.5;
  }

  lookup(key: TlbKey): TlbEntry | null {
    const hash = tlbKeyHash(key);
    const entry = this.entries.get(hash);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    if (entry.successRate < this.staleThreshold && entry.hitCount > 10) {
      this.entries.delete(hash);
      this.misses += 1;
      return null;
    }
    entry.hitCount += 1;
    entry.lastUsed = Date.now();
    this.entries.set(hash, entry);
    this.hits += 1;
    return entry;
  }

  insert(entry: TlbEntry): void {
    const hash = tlbKeyHash(entry.key);
    if (this.entries.size >= this.capacity && !this.entries.has(hash)) {
      this.evict();
    }
    this.entries.set(hash, entry);
  }

  invalidateByServer(serverId: string): number {
    let count = 0;
    for (const [hash, entry] of this.entries) {
      if (entry.serverId === serverId) {
        this.entries.delete(hash);
        count += 1;
      }
    }
    return count;
  }

  invalidate(key: TlbKey): void {
    this.entries.delete(tlbKeyHash(key));
  }

  clear(): void {
    this.entries.clear();
  }

  size(): number {
    return this.entries.size;
  }

  hitRate(): number {
    const total = this.hits + this.misses;
    return total === 0 ? 0 : this.hits / total;
  }

  entriesSnapshot(): TlbEntry[] {
    return [...this.entries.values()];
  }

  private evict(): void {
    let worstHash: string | null = null;
    let worstWeight = Number.POSITIVE_INFINITY;
    for (const [hash, entry] of this.entries) {
      if (entry.hitCount > this.pinThreshold) continue;
      const daysSinceUse = (Date.now() - entry.lastUsed) / 86_400_000;
      const weight = entry.hitCount / (1 + daysSinceUse);
      if (weight < worstWeight) {
        worstWeight = weight;
        worstHash = hash;
      }
    }
    if (worstHash) {
      this.entries.delete(worstHash);
      return;
    }
    const fallback = this.entries.keys().next().value;
    if (fallback) this.entries.delete(fallback);
  }
}

