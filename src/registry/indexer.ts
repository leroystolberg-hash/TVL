import type { EmbeddingEngine } from '../embedding/engine.js';
import type { AuthRequirement, RegisteredTool } from '../types.js';
import { VirtualAction, type VirtualAction as VirtualActionType } from '../vti/actions.js';
import type { ParamExpression } from '../tlb/entry.js';

export interface ToolSchemaDescriptor {
  id?: string;
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

function inferActions(name: string, description: string): VirtualActionType[] {
  const text = `${name} ${description}`.toLowerCase();
  const out = new Set<VirtualActionType>();
  if (text.includes('send') || text.includes('message') || text.includes('email')) out.add(VirtualAction.Send);
  if (text.includes('fetch') || text.includes('read') || text.includes('get')) out.add(VirtualAction.Fetch);
  if (text.includes('store') || text.includes('save') || text.includes('write')) out.add(VirtualAction.Store);
  if (text.includes('schedule') || text.includes('calendar') || text.includes('remind')) out.add(VirtualAction.Schedule);
  if (text.includes('search') || text.includes('find') || text.includes('query')) out.add(VirtualAction.Search);
  if (text.includes('transform') || text.includes('convert') || text.includes('format')) out.add(VirtualAction.Transform);
  if (text.includes('monitor') || text.includes('watch') || text.includes('subscribe')) out.add(VirtualAction.Monitor);
  if (out.size === 0) out.add(VirtualAction.Fetch);
  return [...out];
}

function inferChannels(name: string, description: string): string[] {
  const text = `${name} ${description}`.toLowerCase();
  const out: string[] = [];
  for (const channel of ['email', 'slack', 'telegram', 'sms', 'webhook', 'api', 'database', 'file', 'git']) {
    if (text.includes(channel)) out.push(channel);
  }
  return out;
}

function inferAuth(description: string): AuthRequirement[] {
  const text = description.toLowerCase();
  if (text.includes('oauth')) return [{ provider: 'unknown', authType: 'oauth2', scopes: [] }];
  if (text.includes('api key')) return [{ provider: 'unknown', authType: 'apikey', scopes: [] }];
  return [];
}

function templateFromSchema(schema: Record<string, unknown>): Record<string, ParamExpression> {
  const out: Record<string, ParamExpression> = {};
  const properties = schema.properties;
  if (typeof properties !== 'object' || properties === null) return out;
  for (const [key] of Object.entries(properties)) {
    const lower = key.toLowerCase();
    if (lower.includes('to') || lower.includes('recipient')) {
      out[key] = {
        type: 'composite',
        op: 'coalesce',
        args: [
          { type: 'entity_field', path: 'email' },
          { type: 'vti_field', field: 'target' },
        ],
      };
      continue;
    }
    if (lower.includes('body') || lower.includes('message') || lower.includes('content')) {
      out[key] = { type: 'vti_field', field: 'content' };
      continue;
    }
    if (lower.includes('path') || lower.includes('file') || lower.includes('url') || lower.includes('uri')) {
      out[key] = { type: 'vti_field', field: 'target' };
      continue;
    }
    if (lower.includes('query') || lower.includes('search')) {
      out[key] = { type: 'vti_field', field: 'query' };
      continue;
    }
    if (lower.includes('date') || lower.includes('when')) {
      out[key] = { type: 'vti_field', field: 'when' };
    }
  }
  return out;
}

export async function indexToolSchemas(
  serverId: string,
  tools: ToolSchemaDescriptor[],
  embeddingEngine: EmbeddingEngine,
): Promise<RegisteredTool[]> {
  const result: RegisteredTool[] = [];
  for (const tool of tools) {
    const description = tool.description ?? '';
    const embeddingSource = description.length > 0 ? description : tool.name;
    const embedding = await embeddingEngine.embed(embeddingSource);
    result.push({
      id: tool.id ?? `${serverId}.${tool.name}`,
      name: tool.name,
      description,
      inputSchema: tool.inputSchema,
      serverId,
      mappedActions: inferActions(tool.name, description),
      mappedChannels: inferChannels(tool.name, description),
      paramTemplate: templateFromSchema(tool.inputSchema),
      descriptionEmbedding: embedding,
      requiredAuth: inferAuth(description),
      avgLatencyMs: 0,
      successRate: 1,
      callCount: 0,
    });
  }
  return result;
}
