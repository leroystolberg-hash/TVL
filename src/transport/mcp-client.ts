import type { ChildProcessWithoutNullStreams } from 'node:child_process';

export class TransportError extends Error {
  public readonly context: Record<string, unknown>;

  constructor(message: string, context: Record<string, unknown> = {}) {
    super(message);
    this.name = 'TransportError';
    this.context = context;
  }
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpClientLike {
  initialize(): Promise<void>;
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
}

export class StdioMcpClient implements McpClientLike {
  private readonly child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private buffer = '';
  private initialized = false;

  constructor(child: ChildProcessWithoutNullStreams) {
    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.handleData(chunk));
    child.stderr.on('data', () => undefined);
    child.on('exit', () => {
      for (const [id, handlers] of this.pending) {
        handlers.reject(new TransportError('mcp_process_exited', { id }));
      }
      this.pending.clear();
    });
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.request('initialize', { protocolVersion: '2025-11-01', capabilities: {} });
    this.initialized = true;
  }

  async listTools(): Promise<McpTool[]> {
    const result = await this.request('tools/list', {});
    if (!isRecord(result) || !Array.isArray(result.tools)) return [];
    return result.tools
      .filter(isRecord)
      .map((tool) => ({
        name: typeof tool.name === 'string' ? tool.name : 'unknown',
        description: typeof tool.description === 'string' ? tool.description : undefined,
        inputSchema: isRecord(tool.inputSchema) ? tool.inputSchema : undefined,
      }));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    return this.request('tools/call', { name, arguments: args });
  }

  async close(): Promise<void> {
    if (!this.child.killed) {
      this.child.kill('SIGTERM');
    }
  }

  private request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++;
    const payload: JsonRpcRequest = { jsonrpc: '2.0', id, method, params };
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(`${JSON.stringify(payload)}\n`, 'utf8');
    });
  }

  private handleData(chunk: string): void {
    this.buffer += chunk;
    while (true) {
      const index = this.buffer.indexOf('\n');
      if (index < 0) break;
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line.length === 0) continue;
      let parsed: JsonRpcResponse;
      try {
        parsed = JSON.parse(line) as JsonRpcResponse;
      } catch {
        continue;
      }
      const handlers = this.pending.get(parsed.id);
      if (!handlers) continue;
      this.pending.delete(parsed.id);
      if (parsed.error) {
        handlers.reject(new TransportError(parsed.error.message, { code: parsed.error.code }));
      } else {
        handlers.resolve(parsed.result);
      }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

