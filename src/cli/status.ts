import { type Command } from 'commander';

import type { TvlCore } from '../index.js';

export function registerStatusCommand(program: Command, getCore: () => Promise<TvlCore>): void {
  program
    .command('status')
    .description('show status')
    .action(async () => {
      const core = await getCore();
      const status = await core.getStatus();
      process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    });
}

