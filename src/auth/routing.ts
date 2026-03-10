import type { RegisteredTool } from '../types.js';
import type { AuthGraph } from './graph.js';

export function buildAuthScoreMap(authGraph: AuthGraph, tools: RegisteredTool[]): Map<string, number> {
  const scores = new Map<string, number>();
  for (const tool of tools) {
    scores.set(tool.id, authGraph.authScoreForTool(tool));
  }
  return scores;
}

