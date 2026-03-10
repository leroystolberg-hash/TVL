import { createInterface } from 'node:readline';

interface RpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

interface RpcResponse {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
}

export const NODE_MOCK_SERVER_SOURCE = `
const { createInterface } = require('node:readline');
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(message) { process.stdout.write(JSON.stringify(message) + '\\n'); }
const tools = [
  {
    name: 'mock.send',
    description: 'send email message',
    inputSchema: {
      type: 'object',
      properties: { to: { type: 'string' }, body: { type: 'string' } },
      required: ['to', 'body'],
    },
  },
  {
    name: 'mock.fetch',
    description: 'fetch memory value',
    inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
  }
];
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  if (req.method === 'initialize') {
    send({ jsonrpc: '2.0', id: req.id, result: { capabilities: {}, protocolVersion: '2025-11-01' } });
  } else if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools } });
  } else if (req.method === 'tools/call') {
    const name = req.params?.name;
    const args = req.params?.arguments ?? {};
    send({ jsonrpc: '2.0', id: req.id, result: { name, args, ok: true } });
  } else {
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'method not found' } });
  }
});
`;

function send(message: RpcResponse): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

export function runMockMcpServer(): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const tools = [
    {
      name: 'mock.send',
      description: 'send email message',
      inputSchema: {
        type: 'object',
        properties: { to: { type: 'string' }, body: { type: 'string' } },
        required: ['to', 'body'],
      },
    },
    {
      name: 'mock.fetch',
      description: 'fetch memory value',
      inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
    },
  ];
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let req: RpcRequest;
    try {
      req = JSON.parse(line) as RpcRequest;
    } catch {
      return;
    }
    if (req.method === 'initialize') {
      send({ jsonrpc: '2.0', id: req.id, result: { capabilities: {}, protocolVersion: '2025-11-01' } });
      return;
    }
    if (req.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: req.id, result: { tools } });
      return;
    }
    if (req.method === 'tools/call') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: { name: req.params?.name, args: req.params?.arguments ?? {}, ok: true },
      });
      return;
    }
    send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'method not found' } });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runMockMcpServer();
}

