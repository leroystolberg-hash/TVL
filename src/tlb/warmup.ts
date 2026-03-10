import type { ToolTLB } from './cache.js';
import type { TlbEntry } from './entry.js';

export function warmupTlb(
  tlb: ToolTLB,
  input: { persistence?: TlbEntry[]; registrySeed?: TlbEntry[]; chainSeed?: TlbEntry[] },
): number {
  const allEntries = [...(input.registrySeed ?? []), ...(input.persistence ?? []), ...(input.chainSeed ?? [])];
  let count = 0;
  for (const entry of allEntries) {
    tlb.insert(entry);
    count += 1;
  }
  return count;
}

