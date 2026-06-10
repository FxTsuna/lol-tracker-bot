import { describe, expect, it } from 'vitest';
import { eloToValue, soloQueueElo } from '../../src/scoring/elo.js';
import type { LeagueEntry } from '../../src/types/riot.js';

const entry = (over: Partial<LeagueEntry>): LeagueEntry => ({
  queueType: 'RANKED_SOLO_5x5',
  tier: 'GOLD',
  rank: 'II',
  leaguePoints: 50,
  wins: 10,
  losses: 10,
  ...over,
});

describe('eloToValue', () => {
  it('computes tier*400 + division*100 + LP', () => {
    expect(eloToValue('IRON', 'IV', 0)).toBe(0);
    expect(eloToValue('GOLD', 'II', 50)).toBe(3 * 400 + 2 * 100 + 50); // 1450
    expect(eloToValue('EMERALD', 'I', 99)).toBe(5 * 400 + 3 * 100 + 99); // 2399
  });

  it('ignores division for MASTER and above (LP stacks on tier base)', () => {
    expect(eloToValue('MASTER', 'I', 0)).toBe(7 * 400); // 2800
    expect(eloToValue('GRANDMASTER', 'I', 200)).toBe(8 * 400 + 200);
    expect(eloToValue('CHALLENGER', 'I', 1000)).toBe(9 * 400 + 1000);
    expect(eloToValue('MASTER', 'IV', 300)).toBe(7 * 400 + 300); // division truly ignored
  });

  it('is monotonic at the DIAMOND I 100 LP / MASTER 0 LP boundary', () => {
    expect(eloToValue('DIAMOND', 'I', 100)).toBe(eloToValue('MASTER', 'I', 0));
    expect(eloToValue('DIAMOND', 'I', 99)!).toBeLessThan(eloToValue('MASTER', 'I', 0)!);
    expect(eloToValue('MASTER', 'I', 1)!).toBeGreaterThan(eloToValue('DIAMOND', 'I', 100)!);
  });

  it('returns null for unknown tier or division', () => {
    expect(eloToValue('WOOD', 'IV', 0)).toBeNull();
    expect(eloToValue('GOLD', 'V', 0)).toBeNull();
  });

  it('is case-insensitive', () => {
    expect(eloToValue('gold', 'ii', 50)).toBe(1450);
  });
});

describe('soloQueueElo', () => {
  it('picks the RANKED_SOLO_5x5 entry', () => {
    const entries = [entry({ queueType: 'RANKED_FLEX_SR', tier: 'DIAMOND' }), entry({})];
    expect(soloQueueElo(entries)).toBe(1450);
  });

  it('returns null when there is no solo queue entry', () => {
    expect(soloQueueElo([entry({ queueType: 'RANKED_FLEX_SR' })])).toBeNull();
    expect(soloQueueElo([])).toBeNull();
  });
});
