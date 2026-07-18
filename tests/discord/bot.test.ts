import { Events } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { createBot } from '../../src/discord/bot.js';
import type { CommandDeps } from '../../src/discord/commands.js';

const deps: CommandDeps = {
  riot: { getAccountByRiotId: () => Promise.resolve(null) },
  store: {
    upsertPlayer: () => Promise.resolve(),
    removePlayer: () => Promise.resolve(false),
    listPlayers: () => Promise.resolve([]),
    setConfigValue: () => Promise.resolve(),
  },
  output: { probeOutputChannel: () => Promise.resolve(true) },
};

describe('createBot', () => {
  it('handles gateway error events so they are logged instead of crashing', async () => {
    // Never logs in: construction only, no network.
    const client = createBot({ token: 'test-token', guildId: null }, deps);
    try {
      expect(client.listenerCount(Events.Error)).toBeGreaterThan(0);
      expect(client.listenerCount(Events.ShardError)).toBeGreaterThan(0);
    } finally {
      await client.destroy();
    }
  });
});
