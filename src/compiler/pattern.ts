import type { VirtualAction } from '../vti/actions.js';

export interface CallLogEntry {
  sessionId: string;
  action: VirtualAction;
  timestamp: number;
  success: boolean;
}

export interface PatternCandidate {
  sequence: VirtualAction[];
  frequency: number;
}

function sequenceKey(sequence: VirtualAction[]): string {
  return sequence.join('>');
}

export function detectPatterns(entries: CallLogEntry[], minFrequency = 10): PatternCandidate[] {
  const bySession = new Map<string, CallLogEntry[]>();
  for (const entry of entries) {
    const bucket = bySession.get(entry.sessionId) ?? [];
    bucket.push(entry);
    bySession.set(entry.sessionId, bucket);
  }
  const counts = new Map<string, number>();
  for (const items of bySession.values()) {
    items.sort((a, b) => a.timestamp - b.timestamp);
    for (let start = 0; start < items.length; start += 1) {
      for (let len = 2; len <= 5; len += 1) {
        const slice = items.slice(start, start + len);
        if (slice.length !== len) continue;
        if (!slice.every((entry) => entry.success)) continue;
        const interStepWithinLimit = slice.every((entry, idx) => {
          if (idx === 0) return true;
          return entry.timestamp - slice[idx - 1].timestamp < 60_000;
        });
        if (!interStepWithinLimit) continue;
        const key = sequenceKey(slice.map((entry) => entry.action));
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .filter(([, freq]) => freq >= minFrequency)
    .map(([key, frequency]) => ({
      sequence: key.split('>') as VirtualAction[],
      frequency,
    }))
    .sort((a, b) => b.frequency - a.frequency);
}

