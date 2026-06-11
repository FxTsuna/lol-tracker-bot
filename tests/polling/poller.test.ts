import { describe, expect, it, vi } from 'vitest';
import { loadWeights } from '../../src/config/weights.js';
import { Poller, findFiveStackTeam, type PollerOptions, type PollerRiot, type PollerStore } from '../../src/polling/poller.js';
import type { MatchResult, RegisteredPlayer } from '../../src/types/domain.js';
import type { LeagueEntry, RiotMatch } from '../../src/types/riot.js';
import { makeMatch } from '../fixtures/match.js';

const weights = loadWeights('config/weights.json');

const FIVE_PLAYERS: RegisteredPlayer[] = ['p1', 'p2', 'p3', 'p4', 'p5'].map((puuid) => ({
  discordId: `d-${puuid}`,
  riotId: `${puuid.toUpperCase()}#EUW`,
  puuid,
}));

/** In-memory PollerStore. */
function makeStore(players: RegisteredPlayer[]) {
  const pollState = new Map<string, string | null>();
  const processed = new Map<string, string>();
  const store: PollerStore = {
    listPlayers: () => Promise.resolve(players),
    getLastMatchId: (puuid) =>
      Promise.resolve(
        pollState.has(puuid)
          ? { exists: true, lastMatchId: pollState.get(puuid) ?? null }
          : { exists: false, lastMatchId: null },
      ),
    upsertPollState: (puuid, lastMatchId) => {
      pollState.set(puuid, lastMatchId);
      return Promise.resolve();
    },
    isMatchProcessed: (matchId) => Promise.resolve(processed.has(matchId)),
    markMatchProcessed: (matchId, status) => {
      processed.set(matchId, status);
      return Promise.resolve();
    },
  };
  return { store, pollState, processed };
}

function makeRiot(opts: {
  idsByPuuid?: Record<string, string[]>;
  matches?: Record<string, RiotMatch>;
  leagueError?: boolean;
  matchError?: boolean;
}) {
  const getMatchIdsByPuuid = vi.fn((puuid: string) => Promise.resolve(opts.idsByPuuid?.[puuid] ?? []));
  const getMatch = vi.fn((matchId: string) => {
    if (opts.matchError) return Promise.reject(new Error('riot down'));
    const match = opts.matches?.[matchId];
    return match ? Promise.resolve(match) : Promise.reject(new Error(`no fixture for ${matchId}`));
  });
  const getLeagueEntriesByPuuid = vi.fn(() =>
    opts.leagueError
      ? Promise.reject(new Error('league down'))
      : Promise.resolve([
          { queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', leaguePoints: 50, wins: 1, losses: 1 } satisfies LeagueEntry,
        ]),
  );
  const riot: PollerRiot = { getMatchIdsByPuuid, getMatch, getLeagueEntriesByPuuid };
  return { riot, getMatchIdsByPuuid, getMatch, getLeagueEntriesByPuuid };
}

const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function makePoller(over: Partial<PollerOptions> & Pick<PollerOptions, 'riot' | 'store'>) {
  const onResult = vi.fn((_r: MatchResult, _m: RiotMatch) => Promise.resolve());
  const poller = new Poller({
    weights,
    trackedQueueIds: new Set([400, 420, 430, 440, 490, 700]),
    minGameDurationSec: 300,
    matchIdsCount: 5,
    onResult,
    isOutputConfigured: () => Promise.resolve(true),
    logger: silentLogger,
    ...over,
  });
  return { poller, onResult };
}

describe('findFiveStackTeam', () => {
  it('finds the team with exactly 5 registered players', () => {
    const match = makeMatch();
    expect(findFiveStackTeam(match, new Set(['p1', 'p2', 'p3', 'p4', 'p5']))).toBe(100);
    expect(findFiveStackTeam(match, new Set(['e1', 'e2', 'e3', 'e4', 'e5']))).toBe(200);
  });

  it('returns null when only 4 registered players are on a team', () => {
    const match = makeMatch();
    expect(findFiveStackTeam(match, new Set(['p1', 'p2', 'p3', 'p4']))).toBeNull();
    expect(findFiveStackTeam(match, new Set(['p1', 'p2', 'p3', 'p4', 'e5']))).toBeNull();
  });
});

describe('Poller.pollOnce', () => {
  it('does nothing with fewer than 5 registered players', async () => {
    const { store } = makeStore(FIVE_PLAYERS.slice(0, 4));
    const { riot, getMatchIdsByPuuid } = makeRiot({});
    const { poller } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(getMatchIdsByPuuid).not.toHaveBeenCalled();
  });

  it('first poll baselines the watermark without processing history', async () => {
    const { store, pollState } = makeStore(FIVE_PLAYERS);
    const { riot, getMatch } = makeRiot({ idsByPuuid: { p1: ['EUW1_9', 'EUW1_8'] } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(pollState.get('p1')).toBe('EUW1_9');
    expect(pollState.get('p2')).toBeNull(); // empty history -> null watermark, row exists
    expect(getMatch).not.toHaveBeenCalled();
    expect(onResult).not.toHaveBeenCalled();
  });

  it('processes a new 5-stack match end-to-end and advances watermarks', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const ids = { p1: ['EUW1_100', 'EUW1_99'], p2: ['EUW1_100', 'EUW1_99'], p3: ['EUW1_100', 'EUW1_99'], p4: ['EUW1_100', 'EUW1_99'], p5: ['EUW1_100', 'EUW1_99'] };
    const { riot, getMatch } = makeRiot({ idsByPuuid: ids, matches: { EUW1_100: match } });
    const { poller, onResult } = makePoller({ riot, store });

    await poller.pollOnce();

    expect(getMatch).toHaveBeenCalledTimes(1); // candidates deduped across 5 players
    expect(onResult).toHaveBeenCalledTimes(1);
    const result = onResult.mock.calls[0]?.[0] as MatchResult;
    expect(result.matchId).toBe('EUW1_100');
    expect(result.teamId).toBe(100);
    expect(processed.get('EUW1_100')).toBe('completed');
    expect(pollState.get('p1')).toBe('EUW1_100');
  });

  it('skips an already-processed match without refetching it', async () => {
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    pollState.set('p1', 'EUW1_99');
    for (const p of FIVE_PLAYERS.slice(1)) pollState.set(p.puuid, 'EUW1_100');
    processed.set('EUW1_100', 'completed');
    const { riot, getMatch } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(getMatch).not.toHaveBeenCalled();
    expect(onResult).not.toHaveBeenCalled();
  });

  it('marks non-tracked queues as skipped', async () => {
    const aram = makeMatch({ matchId: 'EUW1_100', queueId: 450 });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: aram } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(processed.get('EUW1_100')).toBe('skipped');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('marks remakes (short games) as skipped', async () => {
    const remake = makeMatch({ matchId: 'EUW1_100', gameDuration: 180 });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: remake } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(processed.get('EUW1_100')).toBe('skipped');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('marks non-5-stack matches as skipped (only 4 registered in the game)', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    // 5th registered player is someone NOT in this match
    const players = [...FIVE_PLAYERS.slice(0, 4), { discordId: 'd-x', riotId: 'X#EUW', puuid: 'someone-else' }];
    const { store, pollState, processed } = makeStore(players);
    for (const p of players) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: match } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(processed.get('EUW1_100')).toBe('skipped');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('marks matches with broken teamPosition as skipped (permanent data issue)', async () => {
    const broken = makeMatch({ matchId: 'EUW1_100', overrides: { e3: { teamPosition: '' } } });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: broken } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(processed.get('EUW1_100')).toBe('skipped');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('leaves the match unprocessed on transient API errors (retried next cycle)', async () => {
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matchError: true });
    const { poller, onResult } = makePoller({ riot, store });
    await expect(poller.pollOnce()).resolves.toBeUndefined(); // never throws
    expect(processed.has('EUW1_100')).toBe(false);
    expect(onResult).not.toHaveBeenCalled();
    expect(pollState.get('p1')).toBe('EUW1_99'); // watermark held back for the retry
  });

  it('rediscovers and completes a match whose fetch failed in the previous cycle', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const riotOpts = { idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: match }, matchError: true };
    const { riot } = makeRiot(riotOpts);
    const { poller, onResult } = makePoller({ riot, store });

    await poller.pollOnce(); // getMatch fails: nothing recorded, watermark held
    expect(processed.has('EUW1_100')).toBe(false);
    expect(pollState.get('p1')).toBe('EUW1_99');

    riotOpts.matchError = false;
    await poller.pollOnce(); // re-derived from the unchanged watermark
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(processed.get('EUW1_100')).toBe('completed');
    expect(pollState.get('p1')).toBe('EUW1_100');
  });

  it('rediscovers a match when posting the result failed', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: match } });
    const flakyOnResult = vi
      .fn((_r: MatchResult, _m: RiotMatch) => Promise.resolve())
      .mockRejectedValueOnce(new Error('discord down'));
    const { poller } = makePoller({ riot, store, onResult: flakyOnResult });

    await poller.pollOnce(); // posting fails: not marked processed, watermark held
    expect(processed.has('EUW1_100')).toBe(false);
    expect(pollState.get('p1')).toBe('EUW1_99');

    await poller.pollOnce(); // retried end-to-end, posted, marked completed
    expect(flakyOnResult).toHaveBeenCalledTimes(2);
    expect(processed.get('EUW1_100')).toBe('completed');
    expect(pollState.get('p1')).toBe('EUW1_100');
  });

  it('treats league lookup failures as unranked and still completes', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: match }, leagueError: true });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(processed.get('EUW1_100')).toBe('completed');
  });

  it('takes the whole id list as new when the watermark fell off the page', async () => {
    const match = makeMatch({ matchId: 'EUW1_104' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    // p1 played 5+ games since last poll; EUW1_99 no longer in the page
    const ids = { p1: ['EUW1_104', 'EUW1_103', 'EUW1_102', 'EUW1_101', 'EUW1_100'] };
    const matches: Record<string, RiotMatch> = {
      EUW1_100: makeMatch({ matchId: 'EUW1_100', queueId: 450 }),
      EUW1_101: makeMatch({ matchId: 'EUW1_101', queueId: 450 }),
      EUW1_102: makeMatch({ matchId: 'EUW1_102', queueId: 450 }),
      EUW1_103: makeMatch({ matchId: 'EUW1_103', queueId: 450 }),
      EUW1_104: match,
    };
    const { riot, getMatch } = makeRiot({ idsByPuuid: ids, matches });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(getMatch).toHaveBeenCalledTimes(5);
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(processed.get('EUW1_104')).toBe('completed');
  });

  it('holds candidates and watermarks until an output channel is configured', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot, getMatch } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: match } });
    const configured = { value: false };
    const { poller, onResult } = makePoller({
      riot,
      store,
      isOutputConfigured: () => Promise.resolve(configured.value),
    });

    await poller.pollOnce(); // no channel yet: nothing fetched, nothing consumed
    expect(getMatch).not.toHaveBeenCalled();
    expect(onResult).not.toHaveBeenCalled();
    expect(processed.has('EUW1_100')).toBe(false);
    expect(pollState.get('p1')).toBe('EUW1_99');

    configured.value = true;
    await poller.pollOnce(); // re-derived from the frozen watermark and posted
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(processed.get('EUW1_100')).toBe('completed');
    expect(pollState.get('p1')).toBe('EUW1_100');
  });

  it('detects a 5-stack whose fifth member registered mid-cycle', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    const outsider = { discordId: 'd-x', riotId: 'X#EUW', puuid: 'someone-else' };
    const before = [...FIVE_PLAYERS.slice(0, 4), outsider];
    const after = [...FIVE_PLAYERS, outsider];
    const { store, pollState, processed } = makeStore(after);
    for (const p of after) pollState.set(p.puuid, 'EUW1_99');
    // First listPlayers call (cycle start) predates p5's /register.
    let firstCall = true;
    store.listPlayers = () => {
      const snapshot = firstCall ? before : after;
      firstCall = false;
      return Promise.resolve(snapshot);
    };
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: match } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(processed.get('EUW1_100')).toBe('completed');
  });

  it('still baselines first-poll players while output is unconfigured', async () => {
    const { store, pollState } = makeStore(FIVE_PLAYERS);
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_9'] } });
    const { poller } = makePoller({ riot, store, isOutputConfigured: () => Promise.resolve(false) });
    await poller.pollOnce();
    expect(pollState.get('p1')).toBe('EUW1_9'); // baseline happens before the gate
  });

  it('continues polling other players when one id fetch fails', async () => {
    const { store, pollState } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const getMatchIdsByPuuid = vi.fn((puuid: string) =>
      puuid === 'p1' ? Promise.reject(new Error('boom')) : Promise.resolve(['EUW1_99']),
    );
    const riot: PollerRiot = {
      getMatchIdsByPuuid,
      getMatch: vi.fn(),
      getLeagueEntriesByPuuid: vi.fn(),
    };
    const { poller } = makePoller({ riot, store });
    await expect(poller.pollOnce()).resolves.toBeUndefined();
    expect(getMatchIdsByPuuid).toHaveBeenCalledTimes(5);
    expect(pollState.get('p2')).toBe('EUW1_99'); // others unaffected
  });
});
