import { describe, expect, it } from 'vitest';
import { rankGaps } from '../../src/scoring/rank.js';
import type { GapScore, ParticipantStats, Role } from '../../src/types/domain.js';

function gap(role: Role, totalGap: number): GapScore {
  const dummy = { puuid: role, name: role, championName: 'X', role, teamId: 100 } as ParticipantStats;
  return { role, player: dummy, opponent: dummy, totalGap, breakdown: [] };
}

describe('rankGaps', () => {
  it('returns max as mvp and min as gapAward', () => {
    const gaps = [gap('TOP', 0.1), gap('JUNGLE', 0.4), gap('MIDDLE', -0.3), gap('BOTTOM', 0), gap('UTILITY', -0.1)];
    const { mvp, gapAward } = rankGaps(gaps);
    expect(mvp.role).toBe('JUNGLE');
    expect(gapAward.role).toBe('MIDDLE');
  });

  it('keeps the first element on ties', () => {
    const gaps = [gap('TOP', 0.2), gap('JUNGLE', 0.2), gap('MIDDLE', -0.2), gap('BOTTOM', -0.2)];
    const { mvp, gapAward } = rankGaps(gaps);
    expect(mvp.role).toBe('TOP');
    expect(gapAward.role).toBe('MIDDLE');
  });

  it('handles a single entry (both awards)', () => {
    const only = gap('TOP', 0.5);
    const { mvp, gapAward } = rankGaps([only]);
    expect(mvp).toBe(only);
    expect(gapAward).toBe(only);
  });

  it('throws on an empty list', () => {
    expect(() => rankGaps([])).toThrow(/empty/);
  });
});
