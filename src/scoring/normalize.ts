import type { RiotMatch, RiotParticipant } from '../types/riot.js';
import { ROLES, type ParticipantStats, type PlayerPair, type Role } from '../types/domain.js';

/** Raised when role pairing is impossible (null/duplicated teamPosition).
 * The poller treats this as a permanent skip, not a transient error. */
export class PairExtractionError extends Error {}

/** Extracts criterion inputs for one participant.
 * Returns null when teamPosition is not a known role.
 * Note: teamKills/teamDamage must already include this participant's own contribution, whatever the return value. */
export function toParticipantStats(
  p: RiotParticipant,
  teamKills: number,
  teamDamage: number,
  eloValue: number | null,
): ParticipantStats | null {
  if (!(ROLES as readonly string[]).includes(p.teamPosition)) return null;
  const killParticipation =
    p.challenges?.killParticipation ?? (teamKills > 0 ? (p.kills + p.assists) / teamKills : 0);
  const damageShare =
    p.challenges?.teamDamagePercentage ?? (teamDamage > 0 ? p.totalDamageDealtToChampions / teamDamage : 0);
  return {
    puuid: p.puuid,
    name: p.riotIdGameName,
    championName: p.championName,
    role: p.teamPosition as Role,
    teamId: p.teamId,
    cs: p.totalMinionsKilled + p.neutralMinionsKilled,
    gold: p.goldEarned,
    xp: p.champExperience,
    visionScore: p.visionScore,
    killParticipation,
    damageShare,
    turretsAndPlates: (p.turretTakedowns ?? 0) + (p.challenges?.turretPlatesTaken ?? 0),
    firstTower: p.firstTowerKill || p.firstTowerAssist ? 1 : 0,
    eloValue,
  };
}

/** Builds the five role pairs: registered team participant vs the enemy
 * participant with the same teamPosition. */
export function extractPairs(
  match: RiotMatch,
  registeredTeamId: number,
  eloByPuuid: Map<string, number | null>,
): PlayerPair[] {
  const teamKills = new Map<number, number>();
  const teamDamage = new Map<number, number>();
  for (const p of match.info.participants) {
    teamKills.set(p.teamId, (teamKills.get(p.teamId) ?? 0) + p.kills);
    teamDamage.set(p.teamId, (teamDamage.get(p.teamId) ?? 0) + p.totalDamageDealtToChampions);
  }

  const byRole = new Map<Role, { player?: ParticipantStats; opponent?: ParticipantStats }>();
  for (const p of match.info.participants) {
    const stats = toParticipantStats(
      p,
      teamKills.get(p.teamId) ?? 0,
      teamDamage.get(p.teamId) ?? 0,
      eloByPuuid.get(p.puuid) ?? null,
    );
    if (stats === null) {
      throw new PairExtractionError(
        `participant ${p.puuid} has invalid teamPosition "${p.teamPosition}" in match ${match.metadata.matchId}`,
      );
    }
    let slot = byRole.get(stats.role);
    if (!slot) {
      slot = {};
      byRole.set(stats.role, slot);
    }
    const side = p.teamId === registeredTeamId ? 'player' : 'opponent';
    if (slot[side] !== undefined) {
      throw new PairExtractionError(
        `duplicate role ${stats.role} on team ${p.teamId} in match ${match.metadata.matchId}`,
      );
    }
    slot[side] = stats;
  }

  const pairs: PlayerPair[] = [];
  for (const role of ROLES) {
    const slot = byRole.get(role);
    if (!slot?.player || !slot.opponent) {
      throw new PairExtractionError(`missing pair for role ${role} in match ${match.metadata.matchId}`);
    }
    pairs.push({ role, player: slot.player, opponent: slot.opponent });
  }
  return pairs;
}
