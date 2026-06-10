import { describe, expect, it } from 'vitest';
import { loadWeights } from '../../src/config/weights.js';
import { PairExtractionError } from '../../src/scoring/normalize.js';
import { scoreMatch } from '../../src/scoring/pipeline.js';
import { flatElo, makeMatch } from '../fixtures/match.js';

const weights = loadWeights('config/weights.json');

describe('scoreMatch', () => {
  it('produces a coherent MatchResult: dominant top = MVP, stomped adc = Gap Award', () => {
    const match = makeMatch({
      overrides: {
        // p1 (TOP) dominates his lane
        p1: {
          totalMinionsKilled: 230,
          neutralMinionsKilled: 20,
          goldEarned: 13000,
          champExperience: 15000,
          firstTowerKill: true,
          challenges: { killParticipation: 0.7, teamDamagePercentage: 0.3, turretPlatesTaken: 4 },
        },
        e1: { totalMinionsKilled: 130, neutralMinionsKilled: 20, goldEarned: 9000, champExperience: 11000 },
        // p4 (BOTTOM) gets stomped
        p4: { totalMinionsKilled: 100, neutralMinionsKilled: 20, goldEarned: 8000 },
        e4: { totalMinionsKilled: 230, neutralMinionsKilled: 20, goldEarned: 13000 },
      },
    });

    const result = scoreMatch(match, 100, flatElo(match), weights);

    expect(result.matchId).toBe('EUW1_1000000001');
    expect(result.teamId).toBe(100);
    expect(result.win).toBe(true);
    expect(result.gameDurationSec).toBe(1800);
    expect(result.allGaps).toHaveLength(5);
    expect(result.mvp.player.puuid).toBe('p1');
    expect(result.mvp.totalGap).toBeGreaterThan(0);
    expect(result.gapAward.player.puuid).toBe('p4');
    expect(result.gapAward.totalGap).toBeLessThan(0);
    // sanity: every total stays in [-1, 1]
    for (const g of result.allGaps) {
      expect(Math.abs(g.totalGap)).toBeLessThanOrEqual(1);
      expect(Number.isFinite(g.totalGap)).toBe(true);
    }
  });

  it('reports a loss when the registered team is 200 and lost', () => {
    const match = makeMatch(); // team 100 wins by default
    const result = scoreMatch(match, 200, flatElo(match), weights);
    expect(result.win).toBe(false);
    expect(result.mvp.player.teamId).toBe(200);
  });

  it('mirror match (identical stats) yields ~0 gaps everywhere', () => {
    const match = makeMatch();
    const result = scoreMatch(match, 100, flatElo(match), weights);
    for (const g of result.allGaps) {
      expect(g.totalGap).toBeCloseTo(0, 5);
    }
  });

  it('propagates PairExtractionError on unusable role data', () => {
    const bad = makeMatch({ overrides: { e3: { teamPosition: '' } } });
    expect(() => scoreMatch(bad, 100, flatElo(bad), weights)).toThrow(PairExtractionError);
  });
});
