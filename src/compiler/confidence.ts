export function decayConfidence(current: number, alpha: number, failures: number): number {
  return Math.max(0, current * Math.exp(-alpha * failures));
}

export function classifyConfidence(
  confidence: number,
  deactivationThreshold: number,
  deletionThreshold: number,
): 'active' | 'deactivated' | 'delete' {
  if (confidence < deletionThreshold) return 'delete';
  if (confidence < deactivationThreshold) return 'deactivated';
  return 'active';
}

