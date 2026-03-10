import { type Command } from 'commander';

import type { TvlCore } from '../index.js';

export function registerChainCommand(program: Command, getCore: () => Promise<TvlCore>): void {
  const chains = program.command('chains').description('compiled chain commands');

  chains.command('list').action(async () => {
    const core = await getCore();
    const result = await core.listChains();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  });

  chains.command('inspect <id>').action(async (id: string) => {
    const core = await getCore();
    const result = await core.inspectChain(id);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  });

  chains.command('invalidate <id>').action(async (id: string) => {
    const core = await getCore();
    await core.invalidateChain(id);
    process.stdout.write(`invalidated ${id}\n`);
  });
}

