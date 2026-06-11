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
  /** Candidates are only consumed once an output channel exists: a 5-stack
   * played before /setchannel is held (frozen watermarks) instead of being
   * marked completed without ever reaching Discord. */
  isOutputConfigured: () => Promise<boolean>;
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

    const candidates = new Set<string>();
    // A player's watermark only advances after every candidate they surfaced
    // reaches a terminal processed state. Advancing eagerly would orphan a
    // match whose fetch/scoring/post failed transiently: the watermark diff
    // is the only discovery channel, so it would never be retried.
    const pendingAdvances: Array<{ puuid: string; newWatermark: string; candidateIds: string[] }> = [];

    for (const player of players) {
      try {
        const ids = await riot.getMatchIdsByPuuid(player.puuid, this.opts.matchIdsCount);
        const state = await store.getLastMatchId(player.puuid);
        if (!state.exists) {
          // First poll for this player: baseline the watermark, never process
          // history (a 5-stack already on the page at this instant is missed
          // by design — accepted MVP trade-off).
          await store.upsertPollState(player.puuid, ids[0] ?? null);
          continue;
        }
        let newIds = ids;
        if (state.lastMatchId !== null) {
          const idx = ids.indexOf(state.lastMatchId);
          newIds = idx === -1 ? ids : ids.slice(0, idx);
        }
        const newest = newIds[0];
        if (newest === undefined) {
          // Nothing new: refresh last_checked_at, watermark unchanged.
          await store.upsertPollState(player.puuid, state.lastMatchId);
          continue;
        }
        for (const id of newIds) candidates.add(id);
        pendingAdvances.push({ puuid: player.puuid, newWatermark: newest, candidateIds: newIds });
      } catch (error) {
        this.log.error(`poll failed for ${player.riotId}`, error);
      }
    }

    // Consuming a candidate without a place to post it would lose the result
    // forever (it gets marked completed). Hold everything — frozen watermarks
    // re-derive the same candidates next cycle — until /setchannel is done.
    // Baselines and no-new-id refreshes above are unaffected.
    if (candidates.size > 0) {
      let configured: boolean;
      try {
        configured = await this.opts.isOutputConfigured();
      } catch (error) {
        this.log.error('output-config check failed, holding candidates', error);
        return;
      }
      if (!configured) {
        this.log.warn(`${candidates.size} candidate(s) held: no output channel configured (/setchannel)`);
        return;
      }
    }

    // Resolving processCandidate means the match is durably recorded in
    // processed_matches (completed or skipped) — or already was.
    const terminal = new Set<string>();
    for (const matchId of candidates) {
      try {
        await this.processCandidate(matchId);
        terminal.add(matchId);
      } catch (error) {
        // Transient failure: not marked processed and the surfacing players'
        // watermarks stay put, so the match is re-derived next cycle.
        this.log.error(`processing failed for match ${matchId} (will retry next cycle)`, error);
      }
    }

    for (const adv of pendingAdvances) {
      if (!adv.candidateIds.every((id) => terminal.has(id))) continue;
      try {
        await store.upsertPollState(adv.puuid, adv.newWatermark);
      } catch (error) {
        // Already-terminal candidates are absorbed by isMatchProcessed on the
        // retry, so a failed advance costs one redundant lookup per id.
        this.log.error(`watermark update failed for ${adv.puuid}`, error);
      }
    }
  }

  private async processCandidate(matchId: string): Promise<void> {
    const { riot, store } = this.opts;
    if (await store.isMatchProcessed(matchId)) return;

    const match = await riot.getMatch(matchId);
    if (!this.opts.trackedQueueIds.has(match.info.queueId)) {
      this.log.info(`match ${matchId} skipped: untracked queue ${match.info.queueId}`);
      await store.markMatchProcessed(matchId, 'skipped');
      return;
    }
    if (match.info.gameDuration < this.opts.minGameDurationSec) {
      this.log.info(`match ${matchId} skipped: remake (${match.info.gameDuration}s)`);
      await store.markMatchProcessed(matchId, 'skipped');
      return;
    }
    // Membership is re-read per candidate, not snapshotted at cycle start: a
    // fifth member registering mid-cycle must not turn this 5-stack into a
    // permanent 'skipped'.
    const registeredPuuids = new Set((await store.listPlayers()).map((p) => p.puuid));
    const teamId = findFiveStackTeam(match, registeredPuuids);
    if (teamId === null) {
      this.log.info(`match ${matchId} skipped: no team with exactly 5 registered players`);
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

    // Post before marking processed: at-least-once by design. A crash between
    // the two calls can duplicate a post next cycle, but never lose one — the
    // match stays unprocessed and held-back watermarks rediscover it.
    await this.opts.onResult(result, match);
    await store.markMatchProcessed(matchId, 'completed', result);
  }
}
