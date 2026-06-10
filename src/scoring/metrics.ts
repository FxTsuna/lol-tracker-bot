import type { ParticipantStats } from '../types/domain.js';
import type { KnownCriterion } from '../config/weights.js';

export type CriterionExtractor = (p: ParticipantStats) => number | null;

/** Tier 1 (MVP) criteria — all derived from match stats + league-v4.
 * Tier 1.5/2/3 metrics plug in here (new extractor + weights entry)
 * without touching the rest of the pipeline. */
export const CRITERIA: Record<KnownCriterion, CriterionExtractor> = {
  csDiff: (p) => p.cs,
  goldDiff: (p) => p.gold,
  xpDiff: (p) => p.xp,
  turretsPlates: (p) => p.turretsAndPlates,
  firstTower: (p) => p.firstTower,
  killParticipation: (p) => p.killParticipation,
  damageShare: (p) => p.damageShare,
  visionScore: (p) => p.visionScore,
  peakElo: (p) => p.eloValue,
};
