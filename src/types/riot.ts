/** Subset of Riot API response shapes used by the bot.
 * Field names mirror the Riot API exactly — do not rename. */

export interface RiotAccount {
  puuid: string;
  gameName: string;
  tagLine: string;
}

export interface LeagueEntry {
  queueType: string; // 'RANKED_SOLO_5x5' | 'RANKED_FLEX_SR' | ...
  tier: string; // 'IRON' .. 'CHALLENGER'
  rank: string; // 'I' | 'II' | 'III' | 'IV'
  leaguePoints: number;
  wins: number;
  losses: number;
}

export interface ParticipantChallenges {
  killParticipation?: number; // 0..1
  teamDamagePercentage?: number; // 0..1
  turretPlatesTaken?: number;
}

export interface RiotParticipant {
  puuid: string;
  riotIdGameName: string;
  riotIdTagline: string;
  championName: string;
  teamId: number; // 100 (blue) | 200 (red)
  teamPosition: string; // 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY' | ''
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  goldEarned: number;
  totalMinionsKilled: number;
  neutralMinionsKilled: number;
  champExperience: number;
  visionScore: number;
  totalDamageDealtToChampions: number;
  turretTakedowns?: number;
  firstTowerKill?: boolean;
  firstTowerAssist?: boolean;
  challenges?: ParticipantChallenges;
}

export interface RiotMatch {
  metadata: {
    matchId: string;
    participants: string[]; // puuids
  };
  info: {
    queueId: number;
    gameDuration: number; // seconds for modern matches
    gameEndTimestamp?: number; // ms epoch
    participants: RiotParticipant[];
  };
}
