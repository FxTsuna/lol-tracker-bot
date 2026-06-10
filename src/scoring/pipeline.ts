import type { WeightsConfig } from '../config/weights.js';
import type { MatchResult } from '../types/domain.js';
import type { RiotMatch } from '../types/riot.js';
import { extractPairs } from './normalize.js';
import { scorePair } from './gap.js';
import { rankGaps } from './rank.js';

/** Full scoring pipeline: RawMatch -> PlayerPairs -> GapScores -> Rankings.
 * Pure function — throws PairExtractionError on unusable role data. */
export function scoreMatch(
  match: RiotMatch,
  registeredTeamId: number,
  eloByPuuid: Map<string, number | null>,
  weights: WeightsConfig,
): MatchResult {
  const pairs = extractPairs(match, registeredTeamId, eloByPuuid);
  const allGaps = pairs.map((pair) => scorePair(pair, weights[pair.role]));
  const { mvp, gapAward } = rankGaps(allGaps);
  const win = match.info.participants.find((p) => p.teamId === registeredTeamId)?.win ?? false;
  return {
    matchId: match.metadata.matchId,
    teamId: registeredTeamId,
    win,
    gameDurationSec: match.info.gameDuration,
    mvp,
    gapAward,
    allGaps,
  };
}
