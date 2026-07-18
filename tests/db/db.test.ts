import { beforeEach, describe, expect, it } from 'vitest';
import { newDb } from 'pg-mem';
import { createPool, type DbPool } from '../../src/db/client.js';
import { SCHEMA_SQL } from '../../src/db/schema.js';
import { listPlayers, removePlayer, upsertPlayer } from '../../src/db/players.js';
import { getLastMatchId, upsertPollState } from '../../src/db/pollState.js';
import { isMatchProcessed, markMatchProcessed } from '../../src/db/matches.js';
import { getConfigValue, setConfigValue } from '../../src/db/config.js';

function makePool(): DbPool {
  const db = newDb();
  db.public.none(SCHEMA_SQL);
  const { Pool } = db.adapters.createPg();
  return new Pool() as unknown as DbPool;
}

describe('createPool', () => {
  it('attaches an idle-client error handler so pg errors do not crash the process', async () => {
    // Never connects: pg only dials on the first query.
    const pool = createPool('postgres://user:pw@localhost:5432/unused');
    try {
      expect(pool.listenerCount('error')).toBeGreaterThan(0);
    } finally {
      await pool.end();
    }
  });
});

const fred = { discordId: 'd1', riotId: 'Fred#EUW', puuid: 'puuid-fred' };

describe('players', () => {
  let pool: DbPool;
  beforeEach(() => {
    pool = makePool();
  });

  it('inserts and lists players', async () => {
    await upsertPlayer(pool, fred);
    await upsertPlayer(pool, { discordId: 'd2', riotId: 'Alice#EUW', puuid: 'puuid-alice' });
    const players = await listPlayers(pool);
    expect(players).toHaveLength(2);
    expect(players.map((p) => p.riotId)).toContain('Fred#EUW');
  });

  it('re-registering the same discord user replaces their riot account', async () => {
    await upsertPlayer(pool, fred);
    await upsertPlayer(pool, { ...fred, riotId: 'FredSmurf#EUW', puuid: 'puuid-smurf' });
    const players = await listPlayers(pool);
    expect(players).toHaveLength(1);
    expect(players[0]).toMatchObject({ discordId: 'd1', riotId: 'FredSmurf#EUW', puuid: 'puuid-smurf' });
  });

  it('account swap with live poll state succeeds and resets to a fresh baseline', async () => {
    await upsertPlayer(pool, fred);
    await upsertPollState(pool, 'puuid-fred', 'EUW1_50');
    // Without the stale-poll-state purge this raises a 23503 FK violation.
    await upsertPlayer(pool, { ...fred, riotId: 'FredSmurf#EUW', puuid: 'puuid-smurf' });
    expect((await getLastMatchId(pool, 'puuid-fred')).exists).toBe(false);
    expect((await getLastMatchId(pool, 'puuid-smurf')).exists).toBe(false); // fresh baseline next poll
  });

  it('same-account re-register keeps the poll state', async () => {
    await upsertPlayer(pool, fred);
    await upsertPollState(pool, 'puuid-fred', 'EUW1_50');
    await upsertPlayer(pool, { ...fred, riotId: 'fred#euw' });
    expect((await getLastMatchId(pool, 'puuid-fred')).lastMatchId).toBe('EUW1_50');
  });

  it('rejects two discord users on the same riot account (unique puuid)', async () => {
    await upsertPlayer(pool, fred);
    await expect(upsertPlayer(pool, { ...fred, discordId: 'd2' })).rejects.toThrow();
  });

  it('removePlayer reports whether a row was deleted', async () => {
    await upsertPlayer(pool, fred);
    expect(await removePlayer(pool, 'd1')).toBe(true);
    expect(await removePlayer(pool, 'd1')).toBe(false);
  });
});

describe('poll state', () => {
  let pool: DbPool;
  beforeEach(async () => {
    pool = makePool();
    await upsertPlayer(pool, fred);
  });

  it('distinguishes "never polled" from "polled with empty history"', async () => {
    expect(await getLastMatchId(pool, 'puuid-fred')).toEqual({ exists: false, lastMatchId: null });
    await upsertPollState(pool, 'puuid-fred', null);
    expect(await getLastMatchId(pool, 'puuid-fred')).toEqual({ exists: true, lastMatchId: null });
  });

  it('stores and updates the watermark', async () => {
    await upsertPollState(pool, 'puuid-fred', 'EUW1_1');
    expect((await getLastMatchId(pool, 'puuid-fred')).lastMatchId).toBe('EUW1_1');
    await upsertPollState(pool, 'puuid-fred', 'EUW1_2');
    expect((await getLastMatchId(pool, 'puuid-fred')).lastMatchId).toBe('EUW1_2');
  });

  it('cascades on player removal', async () => {
    await upsertPollState(pool, 'puuid-fred', 'EUW1_1');
    await removePlayer(pool, 'd1');
    expect((await getLastMatchId(pool, 'puuid-fred')).exists).toBe(false);
  });
});

describe('processed matches', () => {
  let pool: DbPool;
  beforeEach(() => {
    pool = makePool();
  });

  it('marks and detects processed matches', async () => {
    expect(await isMatchProcessed(pool, 'EUW1_1')).toBe(false);
    await markMatchProcessed(pool, 'EUW1_1', 'completed', { matchId: 'EUW1_1' });
    expect(await isMatchProcessed(pool, 'EUW1_1')).toBe(true);
  });

  it('marking twice is idempotent', async () => {
    await markMatchProcessed(pool, 'EUW1_1', 'skipped');
    await markMatchProcessed(pool, 'EUW1_1', 'skipped');
    expect(await isMatchProcessed(pool, 'EUW1_1')).toBe(true);
  });
});

describe('bot config', () => {
  let pool: DbPool;
  beforeEach(() => {
    pool = makePool();
  });

  it('returns null for an unset key, then upserts', async () => {
    expect(await getConfigValue(pool, 'output_channel_id')).toBeNull();
    await setConfigValue(pool, 'output_channel_id', '111');
    expect(await getConfigValue(pool, 'output_channel_id')).toBe('111');
    await setConfigValue(pool, 'output_channel_id', '222');
    expect(await getConfigValue(pool, 'output_channel_id')).toBe('222');
  });
});
