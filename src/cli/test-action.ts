import { type Command } from 'commander';

import { VirtualAction } from '../vti/actions.js';
import type { TvlCore } from '../index.js';

function parseAction(value: string): VirtualAction {
  if (Object.values<string>(VirtualAction).includes(value)) return value as VirtualAction;
  throw new Error(`unknown action: ${value}`);
}

export function registerTestActionCommand(program: Command, getCore: () => Promise<TvlCore>): void {
  program
    .command('test <action>')
    .description('test one virtual action')
    .option('--target <target>')
    .option('--content <content>')
    .option('--query <query>')
    .action(async (actionName: string, opts: Record<string, unknown>) => {
      const core = await getCore();
      const action = parseAction(actionName);
      const result = await core.execute({
        action,
        target: typeof opts.target === 'string' ? opts.target : 'test',
        content: typeof opts.content === 'string' ? opts.content : 'test',
        query: typeof opts.query === 'string' ? opts.query : 'test',
        when: action === VirtualAction.Schedule ? { type: 'relative', expr: 'in 1 minute' } : undefined,
        source:
          action === VirtualAction.Fetch || action === VirtualAction.Transform || action === VirtualAction.Monitor
            ? { type: 'memory', ref: 'test' }
            : undefined,
        operation: action === VirtualAction.Transform ? 'identity' : undefined,
        condition: action === VirtualAction.Monitor ? 'changed' : undefined,
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    });
}

