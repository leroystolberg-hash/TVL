#!/usr/bin/env node

import { Command } from 'commander';

import { TvlCore } from '../index.js';
import { registerCacheCommand } from './cache-cmd.js';
import { registerChainCommand } from './chain-cmd.js';
import { registerRegisterCommand } from './register.js';
import { registerStatusCommand } from './status.js';
import { registerTestActionCommand } from './test-action.js';

let corePromise: Promise<TvlCore> | null = null;

function getCore(): Promise<TvlCore> {
  if (!corePromise) {
    corePromise = Promise.resolve(new TvlCore());
  }
  return corePromise;
}

export async function main(argv = process.argv): Promise<void> {
  const program = new Command();
  program.name('tvl-core').description('Tool Virtualization Layer CLI');

  program
    .command('serve')
    .description('start TVL service loop')
    .action(async () => {
      const core = await getCore();
      await core.serve();
      process.stdout.write('tvl-core started\n');
      const timer = setInterval(() => undefined, 60_000);
      const shutdown = async () => {
        clearInterval(timer);
        if (corePromise) {
          const core = await corePromise;
          await core.shutdown();
        }
        process.exit(0);
      };
      process.on('SIGINT', () => void shutdown());
      process.on('SIGTERM', () => void shutdown());
    });

  program
    .command('metrics')
    .description('export metrics snapshot')
    .option('--format <format>', 'prometheus|json', 'prometheus')
    .action(async (options: { format?: string }) => {
      const core = await getCore();
      const format = options.format === 'json' ? 'json' : 'prometheus';
      process.stdout.write(`${core.exportMetrics(format)}\n`);
    });

  registerRegisterCommand(program, getCore);
  registerStatusCommand(program, getCore);
  registerTestActionCommand(program, getCore);
  registerCacheCommand(program, getCore);
  registerChainCommand(program, getCore);

  await program.parseAsync(argv);
}
