import { type Command } from 'commander';

import type { TvlCore } from '../index.js';
import { VirtualAction } from '../vti/actions.js';

export function registerCacheCommand(program: Command, getCore: () => Promise<TvlCore>): void {
  const cache = program.command('cache').description('cache commands');

  cache.command('stats').action(async () => {
    const core = await getCore();
    const status = await core.getStatus();
    process.stdout.write(`${JSON.stringify({ tlbSize: status.tlbSize, tlbHitRate: status.tlbHitRate }, null, 2)}\n`);
  });

  cache.command('clear').action(async () => {
    const core = await getCore();
    await core.shutdown();
    process.stdout.write('cache clear requested via shutdown flush\n');
  });

  cache.command('warm').action(async () => {
    const core = await getCore();
    core.anticipate([
      VirtualAction.Send,
      VirtualAction.Fetch,
      VirtualAction.Store,
      VirtualAction.Schedule,
      VirtualAction.Search,
      VirtualAction.Transform,
      VirtualAction.Monitor,
    ]);
    process.stdout.write('cache warmup scheduled\n');
  });
}
