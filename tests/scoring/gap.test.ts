import { describe, expect, it } from 'vitest';
import { relativeNormalize, scorePair } from '../../src/scoring/gap.js';
import type { RoleWeights } from '../../src/config/weights.js';
import type { ParticipantStats, PlayerPair } from '../../src/types/domain.js';

function stats(over: Partial<ParticipantStats>): ParticipantStats {
  return {
    puuid: 'p',
    name: 'P',
    championName: 'Garen',
    role: 'TOP',
    teamId: 100,
    cs: 100,
    gold: 10000,
    xp: 12000,
    visionScore: 20,
    killParticipation: 0.5,
    damageShare: 0.2,
    turretsAndPlates: 2,
    firstTower: 0,
    eloValue: 1400,
    ...over,
  };
}

const pair = (player: Partial<ParticipantStats>, opponent: Partial<ParticipantStats>): PlayerPair => ({
  role: 'TOP',
  player: stats({ puuid: 'p1', ...player }),
  opponent: stats({ puuid: 'e1', ...opponent }),
});

describe('relativeNormalize', () => {
  it('computes (player - opponent) / max(|player|, |opponent|)', () => {
    expect(relativeNormalize(150, 100)).toBeCloseTo(50 / 150, 5);
    expect(relativeNormalize(100, 150)).toBeCloseTo(-50 / 150, 5);
  });

  it('handles zero cases', () => {
    expect(relativeNormalize(0, 0)).toBe(0);
    expect(relativeNormalize(1, 0)).toBe(1);
    expect(relativeNormalize(0, 1)).toBe(-1);
  });
});

describe('scorePair', () => {
  it('computes the weighted sum of normalized criteria', () => {
    const weights: RoleWeights = {
      csDiff: { weight: 0.5, normalize: 'relative' },
      goldDiff: { weight: 0.5, normalize: 'relative' },
    };
    const result = scorePair(pair({ cs: 200, gold: 8000 }, { cs: 100, gold: 10000 }), weights);
    // cs: (200-100)/200 = 0.5 -> 0.25 ; gold: (8000-10000)/10000 = -0.2 -> -0.1
    expect(result.totalGap).toBeCloseTo(0.15, 5);
    expect(result.breakdown).toHaveLength(2);
    const cs = result.breakdown.find((b) => b.criterion === 'csDiff');
    expect(cs).toMatchObject({ playerValue: 200, opponentValue: 100, weight: 0.5 });
    expect(cs?.normalized).toBeCloseTo(0.5, 5);
    expect(cs?.weighted).toBeCloseTo(0.25, 5);
  });

  it('inverts the sign for relativeInverted criteria (peakElo)', () => {
    const weights: RoleWeights = { peakElo: { weight: 1, normalize: 'relativeInverted' } };
    const result = scorePair(pair({ eloValue: 2000 }, { eloValue: 1000 }), weights);
    // raw (2000-1000)/2000 = 0.5, inverted -> -0.5 (outranking your opponent raises expectations)
    expect(result.totalGap).toBeCloseTo(-0.5, 5);
  });

  it('skips null criteria and renormalizes by applied weight', () => {
    const weights: RoleWeights = {
      csDiff: { weight: 0.5, normalize: 'relative' },
      peakElo: { weight: 0.5, normalize: 'relativeInverted' },
    };
    const result = scorePair(pair({ cs: 200, eloValue: null }, { cs: 100 }), weights);
    // only csDiff applies: 0.5 * 0.5 / 0.5 = 0.5
    expect(result.totalGap).toBeCloseTo(0.5, 5);
    expect(result.breakdown).toHaveLength(1);
  });

  it('skips zero-weight criteria entirely', () => {
    const weights: RoleWeights = {
      csDiff: { weight: 1, normalize: 'relative' },
      visionScore: { weight: 0, normalize: 'relative' },
    };
    const result = scorePair(pair({ cs: 200, visionScore: 100 }, { cs: 100, visionScore: 1 }), weights);
    expect(result.breakdown).toHaveLength(1);
    expect(result.breakdown[0]?.criterion).toBe('csDiff');
  });

  it('returns 0 when every criterion is missing', () => {
    const weights: RoleWeights = { peakElo: { weight: 1, normalize: 'relativeInverted' } };
    const result = scorePair(pair({ eloValue: null }, { eloValue: null }), weights);
    expect(result.totalGap).toBe(0);
    expect(result.breakdown).toHaveLength(0);
  });

  it('handles the binary firstTower criterion', () => {
    const weights: RoleWeights = { firstTower: { weight: 1, normalize: 'relative' } };
    expect(scorePair(pair({ firstTower: 1 }, { firstTower: 0 }), weights).totalGap).toBe(1);
    expect(scorePair(pair({ firstTower: 0 }, { firstTower: 1 }), weights).totalGap).toBe(-1);
    expect(scorePair(pair({ firstTower: 0 }, { firstTower: 0 }), weights).totalGap).toBe(0);
  });

  it('renormalizes around an inverted criterion when the nullable sibling is missing', () => {
    const weights: RoleWeights = {
      csDiff: { weight: 0.75, normalize: 'relative' },
      peakElo: { weight: 0.25, normalize: 'relativeInverted' },
    };
    // elo missing -> only csDiff applies: (200-100)/200 * 0.75 / 0.75 = 0.5
    const onlyCs = scorePair(pair({ cs: 200, eloValue: null }, { cs: 100 }), weights);
    expect(onlyCs.totalGap).toBeCloseTo(0.5, 5);
    // both present -> cs 0.5*0.75=0.375 ; elo raw (1000-2000)/2000=-0.5 inverted=+0.5 *0.25=0.125 ; total 0.5/1.0
    const both = scorePair(pair({ cs: 200, eloValue: 1000 }, { cs: 100, eloValue: 2000 }), weights);
    expect(both.totalGap).toBeCloseTo(0.5, 5);
    expect(both.breakdown).toHaveLength(2);
  });
});
