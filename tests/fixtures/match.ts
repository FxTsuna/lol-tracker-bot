import type { RiotMatch, RiotParticipant } from '../../src/types/riot.js';

const ROLE_ORDER = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const;

export function makeParticipant(
  base: { puuid: string; teamId: number; teamPosition: string },
  overrides: Partial<RiotParticipant> = {},
): RiotParticipant {
  return {
    riotIdGameName: base.puuid.toUpperCase(),
    riotIdTagline: 'EUW',
    championName: 'Garen',
    win: base.teamId === 100,
    kills: 5,
    deaths: 5,
    assists: 5,
    goldEarned: 10000,
    totalMinionsKilled: 150,
    neutralMinionsKilled: 20,
    champExperience: 12000,
    visionScore: 20,
    totalDamageDealtToChampions: 15000,
    turretTakedowns: 1,
    firstTowerKill: false,
    firstTowerAssist: false,
    // challenges is a nested object: an override replaces it entirely, so pass a full challenges object when overriding any challenge field.
    challenges: { killParticipation: 0.5, teamDamagePercentage: 0.2, turretPlatesTaken: 1 },
    ...base,
    ...overrides,
  };
}

export interface MakeMatchOptions {
  matchId?: string;
  queueId?: number;
  gameDuration?: number;
  /** Keyed by puuid: p1..p5 = team 100 (TOP..UTILITY), e1..e5 = team 200. */
  overrides?: Record<string, Partial<RiotParticipant>>;
}

/** Builds a realistic 10-participant match. Team 100 = p1..p5 (registered
 * friends in most tests), team 200 = e1..e5, paired by role in order
 * TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY. Team 100 wins by default. */
export function makeMatch(opts: MakeMatchOptions = {}): RiotMatch {
  const participants: RiotParticipant[] = [];
  ROLE_ORDER.forEach((role, i) => {
    participants.push(
      makeParticipant({ puuid: `p${i + 1}`, teamId: 100, teamPosition: role }, opts.overrides?.[`p${i + 1}`]),
    );
    participants.push(
      makeParticipant({ puuid: `e${i + 1}`, teamId: 200, teamPosition: role }, opts.overrides?.[`e${i + 1}`]),
    );
  });
  return {
    metadata: {
      matchId: opts.matchId ?? 'EUW1_1000000001',
      participants: participants.map((p) => p.puuid),
    },
    info: {
      queueId: opts.queueId ?? 440,
      gameDuration: opts.gameDuration ?? 1800,
      gameEndTimestamp: 1750000000000,
      participants,
    },
  };
}

/** Elo map giving every participant the same ladder value. */
export function flatElo(match: RiotMatch, value: number | null = 1400): Map<string, number | null> {
  return new Map(match.info.participants.map((p) => [p.puuid, value]));
}
