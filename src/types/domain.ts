export const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const;
export type Role = (typeof ROLES)[number];

export interface RegisteredPlayer {
  discordId: string;
  riotId: string; // "GameName#TAG"
  puuid: string;
}

/** Raw criterion inputs for one participant, extracted from match stats. */
export interface ParticipantStats {
  puuid: string;
  name: string; // riotIdGameName
  championName: string;
  role: Role;
  teamId: number;
  cs: number; // totalMinionsKilled + neutralMinionsKilled
  gold: number;
  xp: number;
  visionScore: number;
  killParticipation: number; // 0..1
  damageShare: number; // 0..1
  turretsAndPlates: number; // turretTakedowns + turretPlatesTaken
  firstTower: number; // 1 if firstTowerKill || firstTowerAssist, else 0
  eloValue: number | null; // ladder number, null = unranked
}

export interface PlayerPair {
  role: Role;
  player: ParticipantStats; // registered-team participant
  opponent: ParticipantStats; // enemy participant, same role
}

export interface CriterionGap {
  criterion: string;
  playerValue: number;
  opponentValue: number;
  normalized: number; // -1..1
  weight: number;
  weighted: number; // normalized * weight
}

export interface GapScore {
  role: Role;
  player: ParticipantStats;
  opponent: ParticipantStats;
  totalGap: number; // -1..1 (weight-renormalized weighted sum)
  breakdown: CriterionGap[];
}

export interface MatchResult {
  matchId: string;
  teamId: number; // the registered 5-stack's team
  win: boolean;
  gameDurationSec: number;
  mvp: GapScore;
  gapAward: GapScore;
  allGaps: GapScore[];
}
