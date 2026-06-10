import type { LeagueEntry } from '../types/riot.js';

const TIER_VALUES: Record<string, number> = {
  IRON: 0,
  BRONZE: 1,
  SILVER: 2,
  GOLD: 3,
  PLATINUM: 4,
  EMERALD: 5,
  DIAMOND: 6,
  MASTER: 7,
  GRANDMASTER: 8,
  CHALLENGER: 9,
};

const DIVISION_VALUES: Record<string, number> = { IV: 0, III: 1, II: 2, I: 3 };

const MASTER_VALUE = TIER_VALUES['MASTER']!;

/** Converts tier/division/LP into one comparable ladder number.
 * One division = 100 points, one tier = 4 divisions = 400 points.
 * Master+ has no divisions: LP stacks directly on the tier base.
 * Coarse approximation around GM/Challenger LP cutoffs — acceptable for a
 * small-weight modifier criterion. */
export function eloToValue(tier: string, rank: string, leaguePoints: number): number | null {
  const tierValue = TIER_VALUES[tier.toUpperCase()];
  if (tierValue === undefined) return null;
  if (tierValue >= MASTER_VALUE) return tierValue * 400 + leaguePoints;
  const divisionValue = DIVISION_VALUES[rank.toUpperCase()];
  if (divisionValue === undefined) return null;
  return tierValue * 400 + divisionValue * 100 + leaguePoints;
}

/** Ladder value of the player's current solo queue rank, or null if unranked. */
export function soloQueueElo(entries: LeagueEntry[]): number | null {
  const solo = entries.find((e) => e.queueType === 'RANKED_SOLO_5x5');
  if (!solo) return null;
  return eloToValue(solo.tier, solo.rank, solo.leaguePoints);
}
