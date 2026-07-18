import { describe, expect, it, vi } from 'vitest';
import {
  handlePlayers,
  handleRegister,
  handleSetChannel,
  handleUnregister,
  parseRiotId,
  type CommandDeps,
} from '../../src/discord/commands.js';
import type { RegisteredPlayer } from '../../src/types/domain.js';

function makeDeps(over: {
  account?: { puuid: string; gameName: string; tagLine: string } | null;
  players?: RegisteredPlayer[];
  removed?: boolean;
  upsertError?: unknown;
  probeOk?: boolean;
} = {}): CommandDeps {
  return {
    riot: {
      getAccountByRiotId: vi.fn(() => Promise.resolve(over.account ?? null)),
    },
    store: {
      upsertPlayer: vi.fn(() => (over.upsertError ? Promise.reject(over.upsertError) : Promise.resolve())),
      removePlayer: vi.fn(() => Promise.resolve(over.removed ?? false)),
      listPlayers: vi.fn(() => Promise.resolve(over.players ?? [])),
      setConfigValue: vi.fn(() => Promise.resolve()),
    },
    output: {
      probeOutputChannel: vi.fn(() => Promise.resolve(over.probeOk ?? true)),
    },
  };
}

describe('parseRiotId', () => {
  it('splits on the last #', () => {
    expect(parseRiotId('Faker#KR1')).toEqual({ gameName: 'Faker', tagLine: 'KR1' });
    expect(parseRiotId('Hide on bush#KR1')).toEqual({ gameName: 'Hide on bush', tagLine: 'KR1' });
    expect(parseRiotId('A#B#C')).toEqual({ gameName: 'A#B', tagLine: 'C' });
  });

  it('rejects malformed inputs', () => {
    expect(parseRiotId('nohash')).toBeNull();
    expect(parseRiotId('#TAG')).toBeNull();
    expect(parseRiotId('Name#')).toBeNull();
    expect(parseRiotId('  #  ')).toBeNull();
  });
});

describe('handleRegister', () => {
  it('registers a player using the API casing of their riot id', async () => {
    const deps = makeDeps({ account: { puuid: 'uuid-1', gameName: 'Faker', tagLine: 'KR1' } });
    const reply = await handleRegister(deps, 'discord-1', 'faker#kr1');
    expect(deps.riot.getAccountByRiotId).toHaveBeenCalledWith('faker', 'kr1');
    expect(deps.store.upsertPlayer).toHaveBeenCalledWith({
      discordId: 'discord-1',
      riotId: 'Faker#KR1',
      puuid: 'uuid-1',
    });
    expect(reply).toContain('Faker#KR1');
    expect(reply).toContain('✅');
  });

  it('rejects an invalid format without calling the API', async () => {
    const deps = makeDeps();
    const reply = await handleRegister(deps, 'discord-1', 'pas-de-tag');
    expect(reply).toContain('❌');
    expect(deps.riot.getAccountByRiotId).not.toHaveBeenCalled();
  });

  it('reports an unknown account', async () => {
    const deps = makeDeps({ account: null });
    const reply = await handleRegister(deps, 'discord-1', 'Ghost#EUW');
    expect(reply).toContain('introuvable');
    expect(deps.store.upsertPlayer).not.toHaveBeenCalled();
  });

  it('reports a riot account already registered by someone else (unique violation)', async () => {
    const deps = makeDeps({
      account: { puuid: 'uuid-1', gameName: 'Faker', tagLine: 'KR1' },
      upsertError: Object.assign(new Error('dup'), { code: '23505' }),
    });
    const reply = await handleRegister(deps, 'discord-2', 'Faker#KR1');
    expect(reply).toContain('déjà enregistré');
  });

  it('rethrows unexpected store errors', async () => {
    const deps = makeDeps({
      account: { puuid: 'uuid-1', gameName: 'Faker', tagLine: 'KR1' },
      upsertError: new Error('db down'),
    });
    await expect(handleRegister(deps, 'discord-1', 'Faker#KR1')).rejects.toThrow('db down');
  });
});

describe('handleUnregister', () => {
  it('confirms removal', async () => {
    const reply = await handleUnregister(makeDeps({ removed: true }), 'discord-1');
    expect(reply).toContain('✅');
  });

  it('tells the user when they were not registered', async () => {
    const reply = await handleUnregister(makeDeps({ removed: false }), 'discord-1');
    expect(reply).toContain("n'es pas");
  });
});

describe('handlePlayers', () => {
  it('lists riot ids with discord mentions', async () => {
    const players = [
      { discordId: 'd1', riotId: 'Fred#EUW', puuid: 'p1' },
      { discordId: 'd2', riotId: 'Alice#EUW', puuid: 'p2' },
    ];
    const reply = await handlePlayers(makeDeps({ players }));
    expect(reply).toContain('Fred#EUW');
    expect(reply).toContain('<@d2>');
    expect(reply).toContain('2');
  });

  it('handles the empty pool', async () => {
    const reply = await handlePlayers(makeDeps({ players: [] }));
    expect(reply).toContain('/register');
  });
});

describe('handleSetChannel', () => {
  it('probes the channel, persists the id, and confirms with a channel mention', async () => {
    const deps = makeDeps();
    const reply = await handleSetChannel(deps, 'chan-42');
    expect(deps.output.probeOutputChannel).toHaveBeenCalledWith('chan-42');
    expect(deps.store.setConfigValue).toHaveBeenCalledWith('output_channel_id', 'chan-42');
    expect(reply).toContain('<#chan-42>');
  });

  it('keeps the previous config and explains when the bot cannot post there', async () => {
    const deps = makeDeps({ probeOk: false });
    const reply = await handleSetChannel(deps, 'chan-42');
    expect(deps.store.setConfigValue).not.toHaveBeenCalled();
    expect(reply).toContain('❌');
    expect(reply.toLowerCase()).toContain('permission');
  });
});
