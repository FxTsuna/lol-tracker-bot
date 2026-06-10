import { describe, expect, it } from 'vitest';
import { PairExtractionError, extractPairs, toParticipantStats } from '../../src/scoring/normalize.js';
import { flatElo, makeMatch, makeParticipant } from '../fixtures/match.js';

describe('toParticipantStats', () => {
  it('maps raw participant fields to criterion inputs', () => {
    const p = makeParticipant(
      { puuid: 'p1', teamId: 100, teamPosition: 'TOP' },
      { firstTowerKill: true, turretTakedowns: 2, challenges: { killParticipation: 0.7, teamDamagePercentage: 0.3, turretPlatesTaken: 3 } },
    );
    const stats = toParticipantStats(p, 20, 50000, 1400);
    expect(stats).toMatchObject({
      puuid: 'p1',
      role: 'TOP',
      cs: 170, // 150 minions + 20 neutral
      gold: 10000,
      xp: 12000,
      visionScore: 20,
      killParticipation: 0.7,
      damageShare: 0.3,
      turretsAndPlates: 5, // 2 takedowns + 3 plates
      firstTower: 1,
      eloValue: 1400,
    });
  });

  it('falls back to computing KP and damage share when challenges are missing', () => {
    const p = makeParticipant(
      { puuid: 'p1', teamId: 100, teamPosition: 'TOP' },
      { challenges: undefined, kills: 5, assists: 5, totalDamageDealtToChampions: 15000, turretTakedowns: undefined },
    );
    const stats = toParticipantStats(p, 20, 60000, null);
    expect(stats?.killParticipation).toBeCloseTo(0.5, 5); // (5+5)/20
    expect(stats?.damageShare).toBeCloseTo(0.25, 5); // 15000/60000
    expect(stats?.turretsAndPlates).toBe(0); // both sources absent
    expect(stats?.eloValue).toBeNull();
  });

  it('handles zero team kills/damage without dividing by zero', () => {
    const p = makeParticipant({ puuid: 'p1', teamId: 100, teamPosition: 'TOP' }, { challenges: undefined });
    const stats = toParticipantStats(p, 0, 0, null);
    expect(stats?.killParticipation).toBe(0);
    expect(stats?.damageShare).toBe(0);
  });

  it('returns null for an invalid teamPosition', () => {
    const p = makeParticipant({ puuid: 'p1', teamId: 100, teamPosition: '' });
    expect(toParticipantStats(p, 20, 50000, null)).toBeNull();
  });
});

describe('extractPairs', () => {
  it('builds the five role pairs with the registered team as "player"', () => {
    const match = makeMatch();
    const pairs = extractPairs(match, 100, flatElo(match));
    expect(pairs).toHaveLength(5);
    expect(pairs.map((p) => p.role)).toEqual(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']);
    for (const pair of pairs) {
      expect(pair.player.teamId).toBe(100);
      expect(pair.opponent.teamId).toBe(200);
      expect(pair.player.role).toBe(pair.opponent.role);
    }
  });

  it('flips sides when the registered team is 200', () => {
    const match = makeMatch();
    const pairs = extractPairs(match, 200, flatElo(match));
    expect(pairs[0]?.player.puuid).toBe('e1');
    expect(pairs[0]?.opponent.puuid).toBe('p1');
  });

  it('throws PairExtractionError on a missing teamPosition', () => {
    const match = makeMatch({ overrides: { e3: { teamPosition: '' } } });
    expect(() => extractPairs(match, 100, flatElo(match))).toThrow(PairExtractionError);
  });

  it('throws PairExtractionError on a duplicated role within a team', () => {
    const match = makeMatch({ overrides: { p2: { teamPosition: 'TOP' } } });
    expect(() => extractPairs(match, 100, flatElo(match))).toThrow(PairExtractionError);
  });

  it('defaults missing elo entries to null', () => {
    const match = makeMatch();
    const pairs = extractPairs(match, 100, new Map());
    expect(pairs[0]?.player.eloValue).toBeNull();
  });

  it('throws PairExtractionError when a role pair is entirely absent (8-player data)', () => {
    const match = makeMatch();
    match.info.participants = match.info.participants.filter((p) => !['p5', 'e5'].includes(p.puuid));
    expect(() => extractPairs(match, 100, flatElo(match))).toThrow(/missing pair for role UTILITY/);
  });
});
