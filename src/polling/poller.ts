import type { WeightsConfig } from '../config/weights.js';
import { soloQueueElo } from '../scoring/elo.js';
import { PairExtractionError } from '../scoring/normalize.js';
import { scoreMatch } from '../scoring/pipeline.js';
import type { MatchResult, RegisteredPlayer } from '../types/domain.js';
import type { LeagueEntry, RiotMatch } from '../types/riot.js';

export interface PollerRiot {
  getMatchIdsByPuuid(puuid: string, count: number): Promise<string[]>;
  getMatch(matchId: string): Promise<RiotMatch>;
  getLeagueEntriesByPuuid(puuid: string): Promise<LeagueEntry[]>;
}

export interface PollerStore {
  listPlayers(): Promise<RegisteredPlayer[]>;
  getLastMatchId(puuid: string): Promise<{ exists: boolean; lastMatchId: string | null }>;
  upsertPollState(puuid: string, lastMatchId: string | null): Promise<void>;
  isMatchProcessed(matchId: string): Promise<boolean>;
  markMatchProcessed(matchId: string, status: 'completed' | 'skipped', result?: MatchResult): Promise<void>;
}

export type Logger = Pick<Console, 'info' | 'warn' | 'error'>;

export interface PollerOptions {
  riot: PollerRiot;
  store: PollerStore;
  weights: WeightsConfig;
  trackedQueueIds: ReadonlySet<number>;
  minGameDurationSec: number;
  matchIdsCount: number;
  /** Called once per detected 5-stack with the scored result (posts to Discord). */
  onResult: (result: MatchResult, match: RiotMatch) => Promise<void>;
  logger?: Logger;
}

/** Returns the teamId (100/200) holding exactly 5 registered players, else null.
 * If both teams somehow qualify (10 registered friends in one game), team 100
 * wins the toss — documented MVP limitation. */
export function findFiveStackTeam(match: RiotMatch, registeredPuuids: ReadonlySet<string>): number | null {
  for (const teamId of [100, 200]) {
    const count = match.info.participants.filter(
      (p) => p.teamId === teamId && registeredPuuids.has(p.puuid),
    ).length;
    if (count === 5) return teamId;
  }
  return null;
}

/** One poll cycle: fetch new match ids per player (watermark diff), dedup
 * candidates, then fetch+score any match with 5 registered players on one team.
 * Never throws — per-player and per-match failures are logged and isolated. */
export class Poller {
  constructor(private readonly opts: PollerOptions) {}

  private get log(): Logger {
    return this.opts.logger ?? console;
  }

  async pollOnce(): Promise<void> {
    const { riot, store } = this.opts;
    const players = await store.listPlayers();
    if (players.length < 5) return; // a 5-stack is impossible

    const registeredPuuids = new Set(players.map((p) => p.puuid));
    const candidates = new Set<string>();

    for (const player of players) {
      try {
        const ids = await riot.getMatchIdsByPuuid(player.puuid, this.opts.matchIdsCount);
        const state = await store.getLastMatchId(player.puuid);
        if (!state.exists) {
          // First poll for this player: baseline the watermark, never process history.
          await store.upsertPollState(player.puuid, ids[0] ?? null);
          continue;
        }
        let newIds = ids;
        if (state.lastMatchId !== null) {
          const idx = ids.indexOf(state.lastMatchId);
          newIds = idx === -1 ? ids : ids.slice(0, idx);
        }
        for (const id of newIds) candidates.add(id);
        await store.upsertPollState(player.puuid, ids[0] ?? state.lastMatchId);
      } catch (error) {
        this.log.error(`poll failed for ${player.riotId}`, error);
      }
    }

    for (const matchId of candidates) {
      try {
        await this.processCandidate(matchId, registeredPuuids);
      } catch (error) {
        // Transient failure: not marked processed, retried next cycle.
        this.log.error(`processing failed for match ${matchId} (will retry next cycle)`, error);
      }
    }
  }

  private async processCandidate(matchId: string, registeredPuuids: ReadonlySet<string>): Promise<void> {
    const { riot, store } = this.opts;
    if (await store.isMatchProcessed(matchId)) return;

    const match = await riot.getMatch(matchId);
    if (!this.opts.trackedQueueIds.has(match.info.queueId)) {
      await store.markMatchProcessed(matchId, 'skipped');
      return;
    }
    if (match.info.gameDuration < this.opts.minGameDurationSec) {
      this.log.info(`match ${matchId} skipped: remake (${match.info.gameDuration}s)`);
      await store.markMatchProcessed(matchId, 'skipped');
      return;
    }
    const teamId = findFiveStackTeam(match, registeredPuuids);
    if (teamId === null) {
      await store.markMatchProcessed(matchId, 'skipped');
      return;
    }

    this.log.info(`5-stack detected in match ${matchId} (team ${teamId})`);

    const eloByPuuid = new Map<string, number | null>();
    for (const p of match.info.participants) {
      try {
        eloByPuuid.set(p.puuid, soloQueueElo(await riot.getLeagueEntriesByPuuid(p.puuid)));
      } catch {
        this.log.warn(`league lookup failed for ${p.puuid}, treating as unranked`);
        eloByPuuid.set(p.puuid, null);
      }
    }

    let result: MatchResult;
    try {
      result = scoreMatch(match, teamId, eloByPuuid, this.opts.weights);
    } catch (error) {
      if (error instanceof PairExtractionError) {
        // Permanent data issue (spec: trust teamPosition, log-only on null).
        this.log.warn(`match ${matchId} skipped: ${error.message}`);
        await store.markMatchProcessed(matchId, 'skipped');
        return;
      }
      throw error;
    }

    await this.opts.onResult(result, match);
    await store.markMatchProcessed(matchId, 'completed', result);
  }
}
