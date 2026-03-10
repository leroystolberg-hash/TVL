import { type Command } from 'commander';

import type { RegisterServerInput, RuntimeConfig } from '../types.js';
import type { TvlCore } from '../index.js';

function parseKeyValuePairs(values: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of values) {
    const [key, value] = item.split('=', 2);
    if (key && value) out[key] = value;
  }
  return out;
}

function parseArgs(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(' ')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function registerRegisterCommand(program: Command, getCore: () => Promise<TvlCore>): void {
  program
    .command('register <name>')
    .description('register MCP server')
    .requiredOption('--runtime <runtime>', 'runtime')
    .option('--path <path>', 'binary path')
    .option('--command <command>', 'command')
    .option('--args <args>', 'space-separated args')
    .option('--url <url>', 'remote url')
    .option('--env <pairs...>', 'KEY=VALUE env pairs')
    .option('--docker-image <image>', 'docker image')
    .option('--docker-tag <tag>', 'docker tag', 'latest')
    .action(async (name: string, opts: Record<string, unknown>) => {
      const core = await getCore();
      const runtime = String(opts.runtime ?? '');
      const args = parseArgs(typeof opts.args === 'string' ? opts.args : undefined);
      const env = parseKeyValuePairs(Array.isArray(opts.env) ? (opts.env as string[]) : []);
      const runtimeConfig: RuntimeConfig = buildRuntimeConfig(runtime, opts, args, env);
      const input: RegisterServerInput = {
        id: name,
        name,
        description: '',
        transport: opts.url ? { type: 'http', url: String(opts.url) } : { type: 'stdio' },
        runtime: runtimeConfig,
      };
      const result = await core.registerServer(input);
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    });
}

function buildRuntimeConfig(
  runtime: string,
  opts: Record<string, unknown>,
  args: string[],
  env: Record<string, string>,
): RuntimeConfig {
  switch (runtime) {
    case 'node':
      return { runtime: 'node', command: (opts.command as 'npx' | 'node' | 'bunx') ?? 'node', args, env };
    case 'python':
      return { runtime: 'python', command: (opts.command as 'python3' | 'uvx' | 'pipx') ?? 'python3', args, env };
    case 'rust':
      return { runtime: 'rust', path: String(opts.path ?? ''), args };
    case 'go':
      return { runtime: 'go', path: String(opts.path ?? ''), args };
    case 'dotnet':
      return { runtime: 'dotnet', command: 'dotnet', args, env };
    case 'docker':
      return { runtime: 'docker', image: String(opts.dockerImage ?? opts['docker-image'] ?? ''), tag: String(opts.dockerTag ?? 'latest'), env };
    case 'generic':
      return { runtime: 'generic', path: String(opts.path ?? ''), args };
    case 'remote':
      return { runtime: 'remote' };
    default:
      throw new Error(`unsupported runtime: ${runtime}`);
  }
}

