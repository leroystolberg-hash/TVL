import type { RegisteredTool } from '../types.js';
import type { VirtualCall } from '../vti/actions.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function inferMissingParameters(input: {
  endpoint: string;
  model: string;
  maxTokens: number;
  timeoutMs: number;
  call: VirtualCall;
  tool: RegisteredTool;
  partial: Record<string, unknown>;
  missing: string[];
}): Promise<Record<string, unknown>> {
  if (input.missing.length === 0) return {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const prompt = [
      'Fill missing tool parameters as JSON object only.',
      `Tool: ${input.tool.name}`,
      `Missing: ${input.missing.join(', ')}`,
      `User call: ${JSON.stringify(input.call)}`,
      `Tool schema: ${JSON.stringify(input.tool.inputSchema)}`,
      `Known params: ${JSON.stringify(input.partial)}`,
    ].join('\n');
    const response = await fetch(`${input.endpoint.replace(/\/$/, '')}/completion`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: input.model,
        prompt,
        max_tokens: input.maxTokens,
        temperature: 0,
      }),
      signal: controller.signal,
    });
    if (!response.ok) return {};
    const json = (await response.json()) as Record<string, unknown>;
    const choicesValue = json.choices;
    const choice0 =
      Array.isArray(choicesValue) && choicesValue.length > 0 && isRecord(choicesValue[0]) ? choicesValue[0] : null;
    const content =
      typeof json.content === 'string'
        ? json.content
        : choice0 && typeof choice0.text === 'string'
          ? choice0.text
          : '{}';
    const parsed = JSON.parse(content) as unknown;
    if (!isRecord(parsed)) return {};
    return parsed;
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
