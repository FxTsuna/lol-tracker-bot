import type { KnownCriterion, RoleWeights } from '../config/weights.js';
import type { CriterionGap, GapScore, PlayerPair } from '../types/domain.js';
import { CRITERIA } from './metrics.js';
import type { CriterionExtractor } from './metrics.js';

/** Relative gap on a 0-centered scale. For non-negative inputs the result
 * is always within [-1, 1]. */
export function relativeNormalize(player: number, opponent: number): number {
  const denom = Math.max(Math.abs(player), Math.abs(opponent));
  if (denom === 0) return 0;
  return (player - opponent) / denom;
}

/** Scores one player/opponent pair against the role's weight config.
 * Criteria with null values (e.g. unranked elo) are skipped and the total
 * is renormalized by the sum of applied weights so totals stay comparable. */
export function scorePair(pair: PlayerPair, weights: RoleWeights): GapScore {
  const breakdown: CriterionGap[] = [];
  let total = 0;
  let appliedWeight = 0;

  for (const [criterion, cfg] of Object.entries(weights)) {
    if (!cfg || cfg.weight === 0) continue;
    const extract = CRITERIA[criterion as KnownCriterion] as CriterionExtractor | undefined;
    if (!extract) continue; // unreachable for validated configs; guards hand-built ones
    const playerValue = extract(pair.player);
    const opponentValue = extract(pair.opponent);
    if (playerValue === null || opponentValue === null) continue;

    let normalized = relativeNormalize(playerValue, opponentValue);
    if (cfg.normalize === 'relativeInverted') normalized = -normalized;
    const weighted = normalized * cfg.weight;
    breakdown.push({ criterion, playerValue, opponentValue, normalized, weight: cfg.weight, weighted });
    total += weighted;
    appliedWeight += cfg.weight;
  }

  return {
    role: pair.role,
    player: pair.player,
    opponent: pair.opponent,
    totalGap: appliedWeight > 0 ? total / appliedWeight : 0,
    breakdown,
  };
}
