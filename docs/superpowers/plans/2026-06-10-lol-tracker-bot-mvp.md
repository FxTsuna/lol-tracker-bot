# LoL Tracker Bot MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the full MVP of the LoL Tracker Bot: a Discord bot that registers players, polls the Riot API every 2 minutes to detect completed 5-stack games, scores each registered player against their lane opponent on 9 criteria, and posts MVP 🏆 + Gap Award 💀 embeds to Discord.

**Architecture:** Modular monolith TypeScript (ESM, NodeNext), single Node.js process. Pure-function scoring pipeline (`RawStats → PlayerPairs → GapScores → Rankings`) driven by a JSON weights config (editable without recompiling). PostgreSQL is the source of truth for the player registry, poll watermarks, and processed-match dedup. All I/O modules (Riot client, DB, Discord) are injected into the poller so every piece of logic is unit-testable with fakes.

**Tech Stack:** Node.js ≥ 20 (dev machine has 22.17), TypeScript 5 strict, discord.js v14, node-cron, pg, dotenv, vitest, pg-mem (in-memory Postgres for DB tests), tsx (dev runner), eslint flat config, PM2 (production).

**Source spec:** `_bmad-output/problem-solution-2026-03-12.md` (architecture, phases 0–5) and `_bmad-output/brainstorming/brainstorm-gap-criteria.md` (criteria matrix).

**Conventions for every task:**
- ESM project (`"type": "module"`): all relative imports use the `.js` extension (`import { x } from './foo.js'` for `foo.ts`). Vitest and tsc (NodeNext) both resolve this.
- User-facing Discord strings are in **French** (the friend group is French). Code, comments, and logs are in English.
- Run commands from the repo root `G:\git\lol-tracker-bot` (PowerShell).
- Commit after each task with the message given in the task.

---

## Key decisions already made (do not re-litigate)

1. **9 MVP criteria** (match stats + league-v4 only, no timeline): `csDiff`, `goldDiff`, `xpDiff`, `turretsPlates`, `firstTower`, `killParticipation`, `damageShare`, `visionScore`, `peakElo`.
2. **Normalization:** relative percentage `(player − opponent) / max(|player|, |opponent|)` → value in [−1, 1] for non-negative inputs. `peakElo` uses the **inverted** variant (facing a stronger opponent compensates your gap, per the brainstorm's "multiplicateur/atténuateur" intent).
3. **Total gap per pair:** weighted sum divided by the sum of *applied* weights (criteria with `null` values — e.g. unranked elo — are skipped and their weight redistributed). Weights per role sum to 1.0, so the division is a no-op when nothing is missing.
4. **MVP** = highest `totalGap`; **Gap Award** = lowest `totalGap`.
5. **5-stack rule (strict):** exactly 5 registered players on the same team. Checked against full match participant list, so propagation races don't matter. If both teams somehow have 5 registered players, only team 100 is processed (documented limitation).
6. **Queue filter:** Summoner's Rift PvP queues `400, 420, 430, 440, 490, 700`. Remakes (gameDuration < 300 s) skipped.
7. **Riot routing:** account-v1 & match-v5 on the *regional* host (default `europe`), league-v4 on the *platform* host (default `euw1`). Both configurable via env.
8. **Rate limiting:** all Riot calls serialized through one queue with a configurable spacing (default 1300 ms) → max ~92 requests / 2 min, under the 100/2 min limit. One retry on 429 honoring `Retry-After`.
9. **First poll for a player = baseline:** store the newest match id without processing history.
10. **teamPosition missing/duplicated** → match marked `skipped` (logged), per spec "trust teamPosition, log-only on null". Transient API errors → match left unprocessed and retried next cycle.
11. **Elo ladder value:** `tier × 400 + division × 100 + LP` (Master+ = `tier × 400 + LP`). Coarse but monotonic; it's a small-weight modifier criterion.
12. **DB schema is code** (`src/db/schema.ts`, idempotent `CREATE TABLE IF NOT EXISTS`, applied at startup). `config/weights.json` lives at the repo root and is read at runtime (`WEIGHTS_PATH` overridable) so weights are tweakable with a restart, no rebuild.

## File structure (final state)

```
config/weights.json              # runtime-editable scoring weights (per role per criterion)
docker-compose.dev.yml           # local PostgreSQL for development
ecosystem.config.cjs             # PM2 production config
.env.example
docs/DEPLOY.md                   # Oracle Cloud deployment guide
scripts/smoke-riot.ts            # manual Riot API smoke check
src/
├── index.ts                     # wiring: env → db → riot → discord → poller → cron
├── types/riot.ts                # Riot API response shapes (subset we use)
├── types/domain.ts              # Role, ParticipantStats, PlayerPair, GapScore, MatchResult
├── config/env.ts                # env loading + validation → AppConfig
├── config/constants.ts          # queue ids, min duration, match ids count, config keys
├── config/weights.ts            # weights.json loader + validation
├── riot/client.ts               # RiotClient: throttled fetch, account/match/league endpoints
├── db/schema.ts                 # SCHEMA_SQL string
├── db/client.ts                 # pg Pool factory + applySchema
├── db/players.ts                # upsertPlayer / removePlayer / listPlayers
├── db/pollState.ts              # getLastMatchId / upsertPollState
├── db/matches.ts                # isMatchProcessed / markMatchProcessed
├── db/config.ts                 # getConfigValue / setConfigValue (bot_config table)
├── scoring/elo.ts               # tier/rank/LP → ladder number, soloQueueElo
├── scoring/metrics.ts           # CRITERIA: criterion key → extractor(ParticipantStats)
├── scoring/normalize.ts         # toParticipantStats + extractPairs (role pairing)
├── scoring/gap.ts               # relativeNormalize + scorePair (weighted sum)
├── scoring/rank.ts              # rankGaps → { mvp, gapAward }
├── scoring/pipeline.ts          # scoreMatch: match → MatchResult
├── polling/poller.ts            # Poller class (DI), findFiveStackTeam
├── polling/scheduler.ts         # createTick (overlap guard) + startPolling (node-cron)
└── discord/
    ├── commands.ts              # parseRiotId + pure command handlers (DI, return strings)
    ├── bot.ts                   # discord.js client, slash command registration, dispatch
    ├── embeds.ts                # MVP / Gap Award / recap embed builders (French)
    └── output.ts                # postResult → configured channel
tests/
├── fixtures/match.ts            # makeParticipant / makeMatch builders
├── config/env.test.ts
├── config/weights.test.ts
├── scoring/{elo,gap,normalize,rank,pipeline}.test.ts
├── riot/client.test.ts
├── db/db.test.ts                # pg-mem
├── polling/{poller,scheduler}.test.ts
└── discord/{commands,embeds}.test.ts
```

---

### Task 1: Project scaffolding

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `eslint.config.js`, `.env.example`
- Modify: `.gitignore`

- [ ] **Step 1: Write `package.json`**

```json
{
  "name": "lol-tracker-bot",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20" },
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc -p tsconfig.build.json",
    "start": "node dist/index.js",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit",
    "lint": "eslint src tests"
  }
}
```

- [ ] **Step 2: Install dependencies (exact commands)**

```powershell
npm install discord.js node-cron pg dotenv
npm install -D typescript tsx vitest @types/node @types/pg @types/node-cron pg-mem eslint @eslint/js typescript-eslint
```

Expected: both commands succeed, `package-lock.json` created. (If `@types/node-cron` warns it is a deprecated stub because node-cron now bundles types, uninstall it: `npm uninstall @types/node-cron`.)

- [ ] **Step 3: Write `tsconfig.json`** (typecheck config — covers src AND tests, no emit)

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "noEmit": true
  },
  "include": ["src", "tests", "scripts", "vitest.config.ts"]
}
```

- [ ] **Step 4: Write `tsconfig.build.json`** (build config — src only, emits to dist)

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "noEmit": false,
    "outDir": "dist",
    "rootDir": "src",
    "sourceMap": true
  },
  "include": ["src"]
}
```

- [ ] **Step 5: Write `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
```

- [ ] **Step 6: Write `eslint.config.js`**

```js
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // tests use _-prefixed placeholders in fakes and destructuring omissions
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
);
```

- [ ] **Step 7: Write `.env.example`**

```
# Discord bot token — https://discord.com/developers/applications
DISCORD_TOKEN=your_discord_bot_token
# Optional: a guild (server) id to register slash commands instantly on one server.
# Leave empty to register global commands (can take up to 1h to propagate).
DISCORD_GUILD_ID=

# Riot production API key — https://developer.riotgames.com
RIOT_API_KEY=RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
# Riot routing. Regional: europe | americas | asia. Platform: euw1 | na1 | kr | ...
RIOT_REGIONAL=europe
RIOT_PLATFORM=euw1

# PostgreSQL connection string
DATABASE_URL=postgres://loltracker:loltracker@localhost:5432/loltracker

# Polling cadence in minutes (1-59) and spacing between Riot API calls in ms
POLL_INTERVAL_MINUTES=2
RIOT_REQUEST_INTERVAL_MS=1300

# Path to the scoring weights file (relative to the working directory)
WEIGHTS_PATH=config/weights.json
```

- [ ] **Step 8: Append to `.gitignore`** (it currently contains `node_modules/`, `.env`, `dist/`) — add coverage and log noise:

```
coverage/
*.log
```

- [ ] **Step 9: Verify toolchain runs**

Run: `npx vitest run --passWithNoTests`
Expected: exits 0, "No test files found" tolerated.

Run: `npm run typecheck`
Expected: exits 0 (no source files yet is fine; tsc may warn "no inputs" — if it errors with "No inputs were found", create `src/index.ts` containing only `export {};` as a placeholder and re-run).

- [ ] **Step 10: Commit**

```powershell
git add -A
git commit -m "chore: bootstrap TypeScript project (vitest, eslint, tsconfig, deps)"
```

---

### Task 2: Shared types

**Files:**
- Create: `src/types/riot.ts`
- Create: `src/types/domain.ts`
- Modify: `src/index.ts` (keep placeholder `export {};` if created in Task 1)

No unit tests (type-only module) — verified by `npm run typecheck`.

- [ ] **Step 1: Write `src/types/riot.ts`** — the subset of Riot API responses we consume:

```ts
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
```

- [ ] **Step 2: Write `src/types/domain.ts`** — the bot's own domain model:

```ts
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
```

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: exits 0.

- [ ] **Step 4: Commit**

```powershell
git add -A
git commit -m "feat: add Riot API and domain types"
```

---

### Task 3: Environment config loader

**Files:**
- Create: `src/config/env.ts`
- Test: `tests/config/env.test.ts`

- [ ] **Step 1: Write the failing tests** — `tests/config/env.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';

const VALID = {
  DISCORD_TOKEN: 'tok',
  RIOT_API_KEY: 'RGAPI-x',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
};

describe('loadConfig', () => {
  it('throws listing every missing required variable', () => {
    expect(() => loadConfig({})).toThrow(/DISCORD_TOKEN.*RIOT_API_KEY.*DATABASE_URL/s);
  });

  it('loads required values and applies defaults', () => {
    const cfg = loadConfig({ ...VALID });
    expect(cfg.discordToken).toBe('tok');
    expect(cfg.riotApiKey).toBe('RGAPI-x');
    expect(cfg.databaseUrl).toBe('postgres://u:p@localhost:5432/db');
    expect(cfg.discordGuildId).toBeNull();
    expect(cfg.riotRegional).toBe('europe');
    expect(cfg.riotPlatform).toBe('euw1');
    expect(cfg.pollIntervalMinutes).toBe(2);
    expect(cfg.riotRequestIntervalMs).toBe(1300);
    expect(cfg.weightsPath).toBe('config/weights.json');
  });

  it('honors overrides', () => {
    const cfg = loadConfig({
      ...VALID,
      DISCORD_GUILD_ID: '123',
      RIOT_REGIONAL: 'americas',
      RIOT_PLATFORM: 'na1',
      POLL_INTERVAL_MINUTES: '5',
      RIOT_REQUEST_INTERVAL_MS: '500',
      WEIGHTS_PATH: 'custom/weights.json',
    });
    expect(cfg.discordGuildId).toBe('123');
    expect(cfg.riotRegional).toBe('americas');
    expect(cfg.riotPlatform).toBe('na1');
    expect(cfg.pollIntervalMinutes).toBe(5);
    expect(cfg.riotRequestIntervalMs).toBe(500);
    expect(cfg.weightsPath).toBe('custom/weights.json');
  });

  it('treats empty strings as missing', () => {
    expect(() => loadConfig({ ...VALID, DISCORD_TOKEN: '  ' })).toThrow(/DISCORD_TOKEN/);
  });

  it('rejects invalid POLL_INTERVAL_MINUTES', () => {
    expect(() => loadConfig({ ...VALID, POLL_INTERVAL_MINUTES: '0' })).toThrow(/POLL_INTERVAL_MINUTES/);
    expect(() => loadConfig({ ...VALID, POLL_INTERVAL_MINUTES: 'abc' })).toThrow(/POLL_INTERVAL_MINUTES/);
    expect(() => loadConfig({ ...VALID, POLL_INTERVAL_MINUTES: '60' })).toThrow(/POLL_INTERVAL_MINUTES/);
  });

  it('rejects invalid RIOT_REQUEST_INTERVAL_MS', () => {
    expect(() => loadConfig({ ...VALID, RIOT_REQUEST_INTERVAL_MS: 'abc' })).toThrow(/RIOT_REQUEST_INTERVAL_MS/);
    expect(() => loadConfig({ ...VALID, RIOT_REQUEST_INTERVAL_MS: '-1' })).toThrow(/RIOT_REQUEST_INTERVAL_MS/);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/config/env.test.ts`
Expected: FAIL — cannot resolve `src/config/env.js`.

- [ ] **Step 3: Write `src/config/env.ts`**

```ts
export interface AppConfig {
  discordToken: string;
  discordGuildId: string | null;
  riotApiKey: string;
  databaseUrl: string;
  riotRegional: string; // 'europe' | 'americas' | 'asia'
  riotPlatform: string; // 'euw1' | 'na1' | ...
  pollIntervalMinutes: number;
  riotRequestIntervalMs: number;
  weightsPath: string;
}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env): AppConfig {
  const missing: string[] = [];
  const required = (key: string): string => {
    const value = env[key]?.trim();
    if (!value) {
      missing.push(key);
      return '';
    }
    return value;
  };

  const discordToken = required('DISCORD_TOKEN');
  const riotApiKey = required('RIOT_API_KEY');
  const databaseUrl = required('DATABASE_URL');
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const pollIntervalMinutes = Number(env.POLL_INTERVAL_MINUTES ?? '2');
  if (!Number.isInteger(pollIntervalMinutes) || pollIntervalMinutes < 1 || pollIntervalMinutes > 59) {
    throw new Error('POLL_INTERVAL_MINUTES must be an integer between 1 and 59');
  }

  const riotRequestIntervalMs = Number(env.RIOT_REQUEST_INTERVAL_MS ?? '1300');
  if (!Number.isFinite(riotRequestIntervalMs) || riotRequestIntervalMs < 0) {
    throw new Error('RIOT_REQUEST_INTERVAL_MS must be a non-negative number');
  }

  return {
    discordToken,
    riotApiKey,
    databaseUrl,
    discordGuildId: env.DISCORD_GUILD_ID?.trim() || null,
    riotRegional: env.RIOT_REGIONAL?.trim() || 'europe',
    riotPlatform: env.RIOT_PLATFORM?.trim() || 'euw1',
    pollIntervalMinutes,
    riotRequestIntervalMs,
    weightsPath: env.WEIGHTS_PATH?.trim() || 'config/weights.json',
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/config/env.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: env config loader with validation"
```

---

### Task 4: Elo ladder conversion

**Files:**
- Create: `src/scoring/elo.ts`
- Test: `tests/scoring/elo.test.ts`

- [ ] **Step 1: Write the failing tests** — `tests/scoring/elo.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { eloToValue, soloQueueElo } from '../../src/scoring/elo.js';
import type { LeagueEntry } from '../../src/types/riot.js';

const entry = (over: Partial<LeagueEntry>): LeagueEntry => ({
  queueType: 'RANKED_SOLO_5x5',
  tier: 'GOLD',
  rank: 'II',
  leaguePoints: 50,
  wins: 10,
  losses: 10,
  ...over,
});

describe('eloToValue', () => {
  it('computes tier*400 + division*100 + LP', () => {
    expect(eloToValue('IRON', 'IV', 0)).toBe(0);
    expect(eloToValue('GOLD', 'II', 50)).toBe(3 * 400 + 2 * 100 + 50); // 1450
    expect(eloToValue('EMERALD', 'I', 99)).toBe(5 * 400 + 3 * 100 + 99); // 2399
  });

  it('ignores division for MASTER and above (LP stacks on tier base)', () => {
    expect(eloToValue('MASTER', 'I', 0)).toBe(7 * 400); // 2800
    expect(eloToValue('GRANDMASTER', 'I', 200)).toBe(8 * 400 + 200);
    expect(eloToValue('CHALLENGER', 'I', 1000)).toBe(9 * 400 + 1000);
  });

  it('is monotonic at the DIAMOND I 100 LP / MASTER 0 LP boundary', () => {
    expect(eloToValue('DIAMOND', 'I', 100)).toBe(eloToValue('MASTER', 'I', 0));
  });

  it('returns null for unknown tier or division', () => {
    expect(eloToValue('WOOD', 'IV', 0)).toBeNull();
    expect(eloToValue('GOLD', 'V', 0)).toBeNull();
  });

  it('is case-insensitive', () => {
    expect(eloToValue('gold', 'ii', 50)).toBe(1450);
  });
});

describe('soloQueueElo', () => {
  it('picks the RANKED_SOLO_5x5 entry', () => {
    const entries = [entry({ queueType: 'RANKED_FLEX_SR', tier: 'DIAMOND' }), entry({})];
    expect(soloQueueElo(entries)).toBe(1450);
  });

  it('returns null when there is no solo queue entry', () => {
    expect(soloQueueElo([entry({ queueType: 'RANKED_FLEX_SR' })])).toBeNull();
    expect(soloQueueElo([])).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/scoring/elo.test.ts`
Expected: FAIL — cannot resolve `src/scoring/elo.js`.

- [ ] **Step 3: Write `src/scoring/elo.ts`**

```ts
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

const MASTER_VALUE = 7;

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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/scoring/elo.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: elo ladder conversion (league-v4 -> comparable number)"
```

---

### Task 5: Scoring weights config

**Files:**
- Create: `config/weights.json` (repo root — runtime-editable)
- Create: `src/config/weights.ts`
- Test: `tests/config/weights.test.ts`

- [ ] **Step 1: Write `config/weights.json`** — weights per role sum to exactly 1.0. `peakElo` is inverted (a stronger opponent attenuates your gap). Tuning these numbers later requires only a bot restart:

```json
{
  "TOP": {
    "csDiff": { "weight": 0.15 },
    "goldDiff": { "weight": 0.2 },
    "xpDiff": { "weight": 0.1 },
    "turretsPlates": { "weight": 0.1 },
    "firstTower": { "weight": 0.05 },
    "killParticipation": { "weight": 0.1 },
    "damageShare": { "weight": 0.1 },
    "visionScore": { "weight": 0.05 },
    "peakElo": { "weight": 0.15, "normalize": "relativeInverted" }
  },
  "JUNGLE": {
    "csDiff": { "weight": 0.1 },
    "goldDiff": { "weight": 0.15 },
    "xpDiff": { "weight": 0.1 },
    "turretsPlates": { "weight": 0 },
    "firstTower": { "weight": 0 },
    "killParticipation": { "weight": 0.25 },
    "damageShare": { "weight": 0.1 },
    "visionScore": { "weight": 0.15 },
    "peakElo": { "weight": 0.15, "normalize": "relativeInverted" }
  },
  "MIDDLE": {
    "csDiff": { "weight": 0.15 },
    "goldDiff": { "weight": 0.2 },
    "xpDiff": { "weight": 0.1 },
    "turretsPlates": { "weight": 0.05 },
    "firstTower": { "weight": 0.05 },
    "killParticipation": { "weight": 0.1 },
    "damageShare": { "weight": 0.15 },
    "visionScore": { "weight": 0.05 },
    "peakElo": { "weight": 0.15, "normalize": "relativeInverted" }
  },
  "BOTTOM": {
    "csDiff": { "weight": 0.15 },
    "goldDiff": { "weight": 0.2 },
    "xpDiff": { "weight": 0.05 },
    "turretsPlates": { "weight": 0.1 },
    "firstTower": { "weight": 0.05 },
    "killParticipation": { "weight": 0.1 },
    "damageShare": { "weight": 0.2 },
    "visionScore": { "weight": 0.05 },
    "peakElo": { "weight": 0.1, "normalize": "relativeInverted" }
  },
  "UTILITY": {
    "csDiff": { "weight": 0 },
    "goldDiff": { "weight": 0.1 },
    "xpDiff": { "weight": 0.1 },
    "turretsPlates": { "weight": 0 },
    "firstTower": { "weight": 0 },
    "killParticipation": { "weight": 0.25 },
    "damageShare": { "weight": 0.05 },
    "visionScore": { "weight": 0.3 },
    "peakElo": { "weight": 0.2, "normalize": "relativeInverted" }
  }
}
```

- [ ] **Step 2: Write the failing tests** — `tests/config/weights.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { loadWeights, parseWeights } from '../../src/config/weights.js';

const validRole = {
  csDiff: { weight: 0.5 },
  goldDiff: { weight: 0.5 },
};
const allRoles = (role: object) => ({
  TOP: role,
  JUNGLE: role,
  MIDDLE: role,
  BOTTOM: role,
  UTILITY: role,
});

describe('parseWeights', () => {
  it('parses a valid config and defaults normalize to "relative"', () => {
    const cfg = parseWeights(JSON.stringify(allRoles(validRole)));
    expect(cfg.TOP.csDiff).toEqual({ weight: 0.5, normalize: 'relative' });
  });

  it('keeps an explicit normalize method', () => {
    const role = { ...validRole, csDiff: { weight: 0.5, normalize: 'relativeInverted' } };
    const cfg = parseWeights(JSON.stringify(allRoles(role)));
    expect(cfg.TOP.csDiff.normalize).toBe('relativeInverted');
  });

  it('rejects a missing role', () => {
    const { UTILITY: _omit, ...rest } = allRoles(validRole);
    expect(() => parseWeights(JSON.stringify(rest))).toThrow(/UTILITY/);
  });

  it('rejects an unknown criterion', () => {
    const role = { ...validRole, bogus: { weight: 0 } };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/bogus/);
  });

  it('rejects weights that do not sum to 1', () => {
    const role = { csDiff: { weight: 0.5 }, goldDiff: { weight: 0.4 } };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/sum to 1/);
  });

  it('rejects negative weights', () => {
    const role = { csDiff: { weight: 1.5 }, goldDiff: { weight: -0.5 } };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/negative/);
  });

  it('rejects an unknown normalize method', () => {
    const role = { ...validRole, csDiff: { weight: 0.5, normalize: 'zscore' } };
    expect(() => parseWeights(JSON.stringify(allRoles(role)))).toThrow(/zscore/);
  });
});

describe('loadWeights', () => {
  it('loads and validates the real shipped config', () => {
    const cfg = loadWeights('config/weights.json');
    expect(cfg.UTILITY.visionScore.weight).toBeGreaterThan(0.2); // support: vision is king
    expect(cfg.TOP.peakElo.normalize).toBe('relativeInverted');
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx vitest run tests/config/weights.test.ts`
Expected: FAIL — cannot resolve `src/config/weights.js`.

- [ ] **Step 4: Write `src/config/weights.ts`**

```ts
import { readFileSync } from 'node:fs';
import { ROLES, type Role } from '../types/domain.js';

export const NORMALIZE_METHODS = ['relative', 'relativeInverted'] as const;
export type NormalizeMethod = (typeof NORMALIZE_METHODS)[number];

export interface CriterionConfig {
  weight: number;
  normalize: NormalizeMethod;
}

export type RoleWeights = Record<string, CriterionConfig>;
export type WeightsConfig = Record<Role, RoleWeights>;

export const KNOWN_CRITERIA = [
  'csDiff',
  'goldDiff',
  'xpDiff',
  'turretsPlates',
  'firstTower',
  'killParticipation',
  'damageShare',
  'visionScore',
  'peakElo',
] as const;

const WEIGHT_SUM_TOLERANCE = 0.001;

export function parseWeights(json: string): WeightsConfig {
  const raw = JSON.parse(json) as Record<string, Record<string, { weight?: unknown; normalize?: unknown }>>;
  const config = {} as WeightsConfig;

  for (const role of ROLES) {
    const roleRaw = raw[role];
    if (!roleRaw || typeof roleRaw !== 'object') {
      throw new Error(`weights config: missing role "${role}"`);
    }
    const roleWeights: RoleWeights = {};
    let sum = 0;
    for (const [criterion, entry] of Object.entries(roleRaw)) {
      if (!(KNOWN_CRITERIA as readonly string[]).includes(criterion)) {
        throw new Error(`weights config: unknown criterion "${criterion}" for role ${role}`);
      }
      const weight = entry.weight;
      if (typeof weight !== 'number' || Number.isNaN(weight)) {
        throw new Error(`weights config: ${role}.${criterion}.weight must be a number`);
      }
      if (weight < 0) {
        throw new Error(`weights config: ${role}.${criterion}.weight is negative`);
      }
      const normalize = entry.normalize ?? 'relative';
      if (!(NORMALIZE_METHODS as readonly string[]).includes(normalize as string)) {
        throw new Error(`weights config: unknown normalize method "${String(normalize)}" on ${role}.${criterion}`);
      }
      roleWeights[criterion] = { weight, normalize: normalize as NormalizeMethod };
      sum += weight;
    }
    if (Math.abs(sum - 1) > WEIGHT_SUM_TOLERANCE) {
      throw new Error(`weights config: weights for role ${role} must sum to 1 (got ${sum.toFixed(3)})`);
    }
    config[role] = roleWeights;
  }
  return config;
}

export function loadWeights(path: string): WeightsConfig {
  return parseWeights(readFileSync(path, 'utf8'));
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run tests/config/weights.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "feat: scoring weights config with validation (sum=1 per role)"
```

---

### Task 6: Criterion extractors + pair scoring

**Files:**
- Create: `src/scoring/metrics.ts`
- Create: `src/scoring/gap.ts`
- Test: `tests/scoring/gap.test.ts`

- [ ] **Step 1: Write the failing tests** — `tests/scoring/gap.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { relativeNormalize, scorePair } from '../../src/scoring/gap.js';
import type { RoleWeights } from '../../src/config/weights.js';
import type { ParticipantStats, PlayerPair } from '../../src/types/domain.js';

function stats(over: Partial<ParticipantStats>): ParticipantStats {
  return {
    puuid: 'p',
    name: 'P',
    championName: 'Garen',
    role: 'TOP',
    teamId: 100,
    cs: 100,
    gold: 10000,
    xp: 12000,
    visionScore: 20,
    killParticipation: 0.5,
    damageShare: 0.2,
    turretsAndPlates: 2,
    firstTower: 0,
    eloValue: 1400,
    ...over,
  };
}

const pair = (player: Partial<ParticipantStats>, opponent: Partial<ParticipantStats>): PlayerPair => ({
  role: 'TOP',
  player: stats({ puuid: 'p1', ...player }),
  opponent: stats({ puuid: 'e1', ...opponent }),
});

describe('relativeNormalize', () => {
  it('computes (player - opponent) / max(|player|, |opponent|)', () => {
    expect(relativeNormalize(150, 100)).toBeCloseTo(50 / 150, 5);
    expect(relativeNormalize(100, 150)).toBeCloseTo(-50 / 150, 5);
  });

  it('handles zero cases', () => {
    expect(relativeNormalize(0, 0)).toBe(0);
    expect(relativeNormalize(1, 0)).toBe(1);
    expect(relativeNormalize(0, 1)).toBe(-1);
  });
});

describe('scorePair', () => {
  it('computes the weighted sum of normalized criteria', () => {
    const weights: RoleWeights = {
      csDiff: { weight: 0.5, normalize: 'relative' },
      goldDiff: { weight: 0.5, normalize: 'relative' },
    };
    const result = scorePair(pair({ cs: 200, gold: 8000 }, { cs: 100, gold: 10000 }), weights);
    // cs: (200-100)/200 = 0.5 -> 0.25 ; gold: (8000-10000)/10000 = -0.2 -> -0.1
    expect(result.totalGap).toBeCloseTo(0.15, 5);
    expect(result.breakdown).toHaveLength(2);
    const cs = result.breakdown.find((b) => b.criterion === 'csDiff');
    expect(cs).toMatchObject({ playerValue: 200, opponentValue: 100, weight: 0.5 });
    expect(cs?.normalized).toBeCloseTo(0.5, 5);
    expect(cs?.weighted).toBeCloseTo(0.25, 5);
  });

  it('inverts the sign for relativeInverted criteria (peakElo)', () => {
    const weights: RoleWeights = { peakElo: { weight: 1, normalize: 'relativeInverted' } };
    const result = scorePair(pair({ eloValue: 2000 }, { eloValue: 1000 }), weights);
    // raw (2000-1000)/2000 = 0.5, inverted -> -0.5 (outranking your opponent raises expectations)
    expect(result.totalGap).toBeCloseTo(-0.5, 5);
  });

  it('skips null criteria and renormalizes by applied weight', () => {
    const weights: RoleWeights = {
      csDiff: { weight: 0.5, normalize: 'relative' },
      peakElo: { weight: 0.5, normalize: 'relativeInverted' },
    };
    const result = scorePair(pair({ cs: 200, eloValue: null }, { cs: 100 }), weights);
    // only csDiff applies: 0.5 * 0.5 / 0.5 = 0.5
    expect(result.totalGap).toBeCloseTo(0.5, 5);
    expect(result.breakdown).toHaveLength(1);
  });

  it('skips zero-weight criteria entirely', () => {
    const weights: RoleWeights = {
      csDiff: { weight: 1, normalize: 'relative' },
      visionScore: { weight: 0, normalize: 'relative' },
    };
    const result = scorePair(pair({ cs: 200, visionScore: 100 }, { cs: 100, visionScore: 1 }), weights);
    expect(result.breakdown).toHaveLength(1);
    expect(result.breakdown[0]?.criterion).toBe('csDiff');
  });

  it('returns 0 when every criterion is missing', () => {
    const weights: RoleWeights = { peakElo: { weight: 1, normalize: 'relativeInverted' } };
    const result = scorePair(pair({ eloValue: null }, { eloValue: null }), weights);
    expect(result.totalGap).toBe(0);
    expect(result.breakdown).toHaveLength(0);
  });

  it('handles the binary firstTower criterion', () => {
    const weights: RoleWeights = { firstTower: { weight: 1, normalize: 'relative' } };
    expect(scorePair(pair({ firstTower: 1 }, { firstTower: 0 }), weights).totalGap).toBe(1);
    expect(scorePair(pair({ firstTower: 0 }, { firstTower: 1 }), weights).totalGap).toBe(-1);
    expect(scorePair(pair({ firstTower: 0 }, { firstTower: 0 }), weights).totalGap).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/scoring/gap.test.ts`
Expected: FAIL — cannot resolve `src/scoring/gap.js`.

- [ ] **Step 3: Write `src/scoring/metrics.ts`**

```ts
import type { ParticipantStats } from '../types/domain.js';

export type CriterionExtractor = (p: ParticipantStats) => number | null;

/** Tier 1 (MVP) criteria — all derived from match stats + league-v4.
 * Tier 1.5/2/3 metrics plug in here (new extractor + weights entry)
 * without touching the rest of the pipeline. */
export const CRITERIA: Record<string, CriterionExtractor> = {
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
```

- [ ] **Step 4: Write `src/scoring/gap.ts`**

```ts
import type { RoleWeights } from '../config/weights.js';
import type { CriterionGap, GapScore, PlayerPair } from '../types/domain.js';
import { CRITERIA } from './metrics.js';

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
    if (cfg.weight === 0) continue;
    const extract = CRITERIA[criterion];
    if (!extract) continue; // validated upstream; defensive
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
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run tests/scoring/gap.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "feat: criterion extractors and weighted pair scoring"
```

---

### Task 7: Match fixture builder + pair extraction

**Files:**
- Create: `tests/fixtures/match.ts`
- Create: `src/scoring/normalize.ts`
- Test: `tests/scoring/normalize.test.ts`

- [ ] **Step 1: Write the shared test fixture** — `tests/fixtures/match.ts` (used by scoring, polling, and embed tests):

```ts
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
    // NOTE: overrides replace this whole object — pass a full challenges
    // object when overriding any challenge field.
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
```

- [ ] **Step 2: Write the failing tests** — `tests/scoring/normalize.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { PairExtractionError, extractPairs, toParticipantStats } from '../../src/scoring/normalize.js';
import { flatElo, makeMatch, makeParticipant } from '../fixtures/match.js';

describe('toParticipantStats', () => {
  it('maps raw participant fields to criterion inputs', () => {
    const p = makeParticipant(
      { puuid: 'p1', teamId: 100, teamPosition: 'TOP' },
      { firstTowerKill: true, turretTakedowns: 2, challenges: { killParticipation: 0.7, teamDamagePercentage: 0.3, turretPlatesTaken: 3 } },
    );
    const stats = toParticipantStats(p, 20, 50000, 1400);
    expect(stats).toMatchObject({
      puuid: 'p1',
      role: 'TOP',
      cs: 170, // 150 minions + 20 neutral
      gold: 10000,
      xp: 12000,
      visionScore: 20,
      killParticipation: 0.7,
      damageShare: 0.3,
      turretsAndPlates: 5, // 2 takedowns + 3 plates
      firstTower: 1,
      eloValue: 1400,
    });
  });

  it('falls back to computing KP and damage share when challenges are missing', () => {
    const p = makeParticipant(
      { puuid: 'p1', teamId: 100, teamPosition: 'TOP' },
      { challenges: undefined, kills: 5, assists: 5, totalDamageDealtToChampions: 15000 },
    );
    const stats = toParticipantStats(p, 20, 60000, null);
    expect(stats?.killParticipation).toBeCloseTo(0.5, 5); // (5+5)/20
    expect(stats?.damageShare).toBeCloseTo(0.25, 5); // 15000/60000
    expect(stats?.turretsAndPlates).toBe(1); // takedowns only, no plates data
    expect(stats?.eloValue).toBeNull();
  });

  it('handles zero team kills/damage without dividing by zero', () => {
    const p = makeParticipant({ puuid: 'p1', teamId: 100, teamPosition: 'TOP' }, { challenges: undefined });
    const stats = toParticipantStats(p, 0, 0, null);
    expect(stats?.killParticipation).toBe(0);
    expect(stats?.damageShare).toBe(0);
  });

  it('returns null for an invalid teamPosition', () => {
    const p = makeParticipant({ puuid: 'p1', teamId: 100, teamPosition: '' });
    expect(toParticipantStats(p, 20, 50000, null)).toBeNull();
  });
});

describe('extractPairs', () => {
  it('builds the five role pairs with the registered team as "player"', () => {
    const match = makeMatch();
    const pairs = extractPairs(match, 100, flatElo(match));
    expect(pairs).toHaveLength(5);
    expect(pairs.map((p) => p.role)).toEqual(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']);
    for (const pair of pairs) {
      expect(pair.player.teamId).toBe(100);
      expect(pair.opponent.teamId).toBe(200);
      expect(pair.player.role).toBe(pair.opponent.role);
    }
  });

  it('flips sides when the registered team is 200', () => {
    const match = makeMatch();
    const pairs = extractPairs(match, 200, flatElo(match));
    expect(pairs[0]?.player.puuid).toBe('e1');
    expect(pairs[0]?.opponent.puuid).toBe('p1');
  });

  it('throws PairExtractionError on a missing teamPosition', () => {
    const match = makeMatch({ overrides: { e3: { teamPosition: '' } } });
    expect(() => extractPairs(match, 100, flatElo(match))).toThrow(PairExtractionError);
  });

  it('throws PairExtractionError on a duplicated role within a team', () => {
    const match = makeMatch({ overrides: { p2: { teamPosition: 'TOP' } } });
    expect(() => extractPairs(match, 100, flatElo(match))).toThrow(PairExtractionError);
  });

  it('defaults missing elo entries to null', () => {
    const match = makeMatch();
    const pairs = extractPairs(match, 100, new Map());
    expect(pairs[0]?.player.eloValue).toBeNull();
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx vitest run tests/scoring/normalize.test.ts`
Expected: FAIL — cannot resolve `src/scoring/normalize.js`.

- [ ] **Step 4: Write `src/scoring/normalize.ts`**

```ts
import type { RiotMatch, RiotParticipant } from '../types/riot.js';
import { ROLES, type ParticipantStats, type PlayerPair, type Role } from '../types/domain.js';

/** Raised when role pairing is impossible (null/duplicated teamPosition).
 * The poller treats this as a permanent skip, not a transient error. */
export class PairExtractionError extends Error {}

/** Extracts criterion inputs for one participant.
 * Returns null when teamPosition is not a known role. */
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
    const slot = byRole.get(stats.role) ?? {};
    const side = p.teamId === registeredTeamId ? 'player' : 'opponent';
    if (slot[side] !== undefined) {
      throw new PairExtractionError(
        `duplicate role ${stats.role} on team ${p.teamId} in match ${match.metadata.matchId}`,
      );
    }
    slot[side] = stats;
    byRole.set(stats.role, slot);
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
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run tests/scoring/normalize.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "feat: participant stats extraction and role pairing"
```

---

### Task 8: Ranking + full scoring pipeline

**Files:**
- Create: `src/scoring/rank.ts`
- Create: `src/scoring/pipeline.ts`
- Test: `tests/scoring/rank.test.ts`
- Test: `tests/scoring/pipeline.test.ts`

- [ ] **Step 1: Write the failing rank tests** — `tests/scoring/rank.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { rankGaps } from '../../src/scoring/rank.js';
import type { GapScore, ParticipantStats, Role } from '../../src/types/domain.js';

function gap(role: Role, totalGap: number): GapScore {
  const dummy = { puuid: role, name: role, championName: 'X', role, teamId: 100 } as ParticipantStats;
  return { role, player: dummy, opponent: dummy, totalGap, breakdown: [] };
}

describe('rankGaps', () => {
  it('returns max as mvp and min as gapAward', () => {
    const gaps = [gap('TOP', 0.1), gap('JUNGLE', 0.4), gap('MIDDLE', -0.3), gap('BOTTOM', 0), gap('UTILITY', -0.1)];
    const { mvp, gapAward } = rankGaps(gaps);
    expect(mvp.role).toBe('JUNGLE');
    expect(gapAward.role).toBe('MIDDLE');
  });

  it('keeps the first element on ties', () => {
    const gaps = [gap('TOP', 0.2), gap('JUNGLE', 0.2), gap('MIDDLE', -0.2), gap('BOTTOM', -0.2)];
    const { mvp, gapAward } = rankGaps(gaps);
    expect(mvp.role).toBe('TOP');
    expect(gapAward.role).toBe('MIDDLE');
  });

  it('handles a single entry (both awards)', () => {
    const only = gap('TOP', 0.5);
    const { mvp, gapAward } = rankGaps([only]);
    expect(mvp).toBe(only);
    expect(gapAward).toBe(only);
  });

  it('throws on an empty list', () => {
    expect(() => rankGaps([])).toThrow(/empty/);
  });
});
```

- [ ] **Step 2: Run rank tests to verify they fail**

Run: `npx vitest run tests/scoring/rank.test.ts`
Expected: FAIL — cannot resolve `src/scoring/rank.js`.

- [ ] **Step 3: Write `src/scoring/rank.ts`**

```ts
import type { GapScore } from '../types/domain.js';

/** MVP = biggest positive gap on the lane opponent.
 * Gap Award = most gapped player (lowest total). */
export function rankGaps(gaps: GapScore[]): { mvp: GapScore; gapAward: GapScore } {
  const [first, ...rest] = gaps;
  if (!first) throw new Error('Cannot rank an empty gap list');
  let mvp = first;
  let gapAward = first;
  for (const g of rest) {
    if (g.totalGap > mvp.totalGap) mvp = g;
    if (g.totalGap < gapAward.totalGap) gapAward = g;
  }
  return { mvp, gapAward };
}
```

- [ ] **Step 4: Run rank tests to verify they pass**

Run: `npx vitest run tests/scoring/rank.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Write the failing pipeline tests** — `tests/scoring/pipeline.test.ts`. This is the spec's Phase 3 validation: mocked match data through the full pipeline with the **real shipped weights**, verifying coherent scores:

```ts
import { describe, expect, it } from 'vitest';
import { loadWeights } from '../../src/config/weights.js';
import { scoreMatch } from '../../src/scoring/pipeline.js';
import { flatElo, makeMatch } from '../fixtures/match.js';

const weights = loadWeights('config/weights.json');

describe('scoreMatch', () => {
  it('produces a coherent MatchResult: dominant top = MVP, stomped adc = Gap Award', () => {
    const match = makeMatch({
      overrides: {
        // p1 (TOP) dominates his lane
        p1: {
          totalMinionsKilled: 230,
          neutralMinionsKilled: 20,
          goldEarned: 13000,
          champExperience: 15000,
          firstTowerKill: true,
          challenges: { killParticipation: 0.7, teamDamagePercentage: 0.3, turretPlatesTaken: 4 },
        },
        e1: { totalMinionsKilled: 130, neutralMinionsKilled: 20, goldEarned: 9000, champExperience: 11000 },
        // p4 (BOTTOM) gets stomped
        p4: { totalMinionsKilled: 100, neutralMinionsKilled: 20, goldEarned: 8000 },
        e4: { totalMinionsKilled: 230, neutralMinionsKilled: 20, goldEarned: 13000 },
      },
    });

    const result = scoreMatch(match, 100, flatElo(match), weights);

    expect(result.matchId).toBe('EUW1_1000000001');
    expect(result.teamId).toBe(100);
    expect(result.win).toBe(true);
    expect(result.gameDurationSec).toBe(1800);
    expect(result.allGaps).toHaveLength(5);
    expect(result.mvp.player.puuid).toBe('p1');
    expect(result.mvp.totalGap).toBeGreaterThan(0);
    expect(result.gapAward.player.puuid).toBe('p4');
    expect(result.gapAward.totalGap).toBeLessThan(0);
    // sanity: every total stays in [-1, 1]
    for (const g of result.allGaps) {
      expect(Math.abs(g.totalGap)).toBeLessThanOrEqual(1);
      expect(Number.isFinite(g.totalGap)).toBe(true);
    }
  });

  it('reports a loss when the registered team is 200 and lost', () => {
    const match = makeMatch(); // team 100 wins by default
    const result = scoreMatch(match, 200, flatElo(match), weights);
    expect(result.win).toBe(false);
    expect(result.mvp.player.teamId).toBe(200);
  });

  it('mirror match (identical stats) yields ~0 gaps everywhere', () => {
    const match = makeMatch();
    const result = scoreMatch(match, 100, flatElo(match), weights);
    for (const g of result.allGaps) {
      expect(g.totalGap).toBeCloseTo(0, 5);
    }
  });
});
```

- [ ] **Step 6: Run pipeline tests to verify they fail**

Run: `npx vitest run tests/scoring/pipeline.test.ts`
Expected: FAIL — cannot resolve `src/scoring/pipeline.js`.

- [ ] **Step 7: Write `src/scoring/pipeline.ts`**

```ts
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
```

- [ ] **Step 8: Run pipeline tests to verify they pass**

Run: `npx vitest run tests/scoring/pipeline.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 9: Commit**

```powershell
git add -A
git commit -m "feat: gap ranking and end-to-end scoring pipeline"
```

---

### Task 9: Riot API client

**Files:**
- Create: `src/riot/client.ts`
- Create: `scripts/smoke-riot.ts`
- Test: `tests/riot/client.test.ts`

- [ ] **Step 1: Write the failing tests** — `tests/riot/client.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { RiotApiError, RiotClient, type FetchFn } from '../../src/riot/client.js';

type FetchResponse = Awaited<ReturnType<FetchFn>>;

function ok(body: unknown): FetchResponse {
  return {
    status: 200,
    headers: { get: () => null },
    json: () => Promise.resolve(body),
  };
}

function err(status: number, headers: Record<string, string> = {}): FetchResponse {
  return {
    status,
    headers: { get: (name: string) => headers[name] ?? null },
    json: () => Promise.resolve({}),
  };
}

interface Recorded {
  urls: string[];
  headers: Array<Record<string, string> | undefined>;
}

function makeClient(
  responses: FetchResponse[],
  opts: { minIntervalMs?: number; sleeps?: number[] } = {},
): { client: RiotClient; recorded: Recorded } {
  const recorded: Recorded = { urls: [], headers: [] };
  const fetchFn: FetchFn = (url, init) => {
    recorded.urls.push(url);
    recorded.headers.push(init?.headers);
    const next = responses.shift();
    if (!next) throw new Error('no scripted response left');
    return Promise.resolve(next);
  };
  const client = new RiotClient({
    apiKey: 'RGAPI-test',
    regional: 'europe',
    platform: 'euw1',
    minIntervalMs: opts.minIntervalMs ?? 0,
    fetchFn,
    sleepFn: (ms) => {
      opts.sleeps?.push(ms);
      return Promise.resolve();
    },
  });
  return { client, recorded };
}

describe('RiotClient', () => {
  it('calls the account endpoint on the regional host with the api key header', async () => {
    const account = { puuid: 'uuid-1', gameName: 'Faker', tagLine: 'KR1' };
    const { client, recorded } = makeClient([ok(account)]);
    const result = await client.getAccountByRiotId('Faker', 'KR1');
    expect(result).toEqual(account);
    expect(recorded.urls[0]).toBe(
      'https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/Faker/KR1',
    );
    expect(recorded.headers[0]).toMatchObject({ 'X-Riot-Token': 'RGAPI-test' });
  });

  it('URL-encodes game names with spaces', async () => {
    const { client, recorded } = makeClient([ok({ puuid: 'x', gameName: 'Hide on bush', tagLine: 'KR1' })]);
    await client.getAccountByRiotId('Hide on bush', 'KR1');
    expect(recorded.urls[0]).toContain('/by-riot-id/Hide%20on%20bush/KR1');
  });

  it('returns null when the account does not exist (404)', async () => {
    const { client } = makeClient([err(404)]);
    expect(await client.getAccountByRiotId('Nobody', 'EUW')).toBeNull();
  });

  it('throws RiotApiError with the status for other errors', async () => {
    const { client } = makeClient([err(500)]);
    await expect(client.getMatch('EUW1_1')).rejects.toThrowError(RiotApiError);
    const { client: c2 } = makeClient([err(403)]);
    await expect(c2.getMatch('EUW1_1')).rejects.toMatchObject({ status: 403 });
  });

  it('retries once on 429 honoring Retry-After', async () => {
    const sleeps: number[] = [];
    const { client, recorded } = makeClient([err(429, { 'Retry-After': '2' }), ok(['EUW1_1'])], { sleeps });
    const ids = await client.getMatchIdsByPuuid('puuid-1', 5);
    expect(ids).toEqual(['EUW1_1']);
    expect(recorded.urls).toHaveLength(2);
    expect(sleeps).toContain(2000);
  });

  it('gives up after a second 429', async () => {
    const sleeps: number[] = [];
    const { client } = makeClient([err(429), err(429)], { sleeps });
    await expect(client.getMatchIdsByPuuid('p', 5)).rejects.toMatchObject({ status: 429 });
  });

  it('builds match-ids and match URLs on the regional host', async () => {
    const { client, recorded } = makeClient([ok([]), ok({ metadata: {}, info: {} })]);
    await client.getMatchIdsByPuuid('puuid-1', 7);
    await client.getMatch('EUW1_42');
    expect(recorded.urls[0]).toBe(
      'https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/puuid-1/ids?start=0&count=7',
    );
    expect(recorded.urls[1]).toBe('https://europe.api.riotgames.com/lol/match/v5/matches/EUW1_42');
  });

  it('builds league URL on the platform host', async () => {
    const { client, recorded } = makeClient([ok([])]);
    await client.getLeagueEntriesByPuuid('puuid-1');
    expect(recorded.urls[0]).toBe(
      'https://euw1.api.riotgames.com/lol/league/v4/entries/by-puuid/puuid-1',
    );
  });

  it('serializes concurrent requests (second fetch starts after the first resolves)', async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const fetchFn: FetchFn = async (url) => {
      order.push(`start:${url.slice(-1)}`);
      if (order.length === 1) await gate;
      order.push(`end:${url.slice(-1)}`);
      return ok([]);
    };
    const client = new RiotClient({
      apiKey: 'k',
      regional: 'europe',
      platform: 'euw1',
      minIntervalMs: 0,
      fetchFn,
      sleepFn: () => Promise.resolve(),
    });
    const p1 = client.getMatchIdsByPuuid('a', 5);
    const p2 = client.getMatchIdsByPuuid('b', 5);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['start:a']); // second request has not started
    releaseFirst();
    await Promise.all([p1, p2]);
    expect(order).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
  });

  it('keeps the queue alive after a failure', async () => {
    const { client } = makeClient([err(500), ok(['EUW1_2'])]);
    await expect(client.getMatchIdsByPuuid('a', 5)).rejects.toThrowError(RiotApiError);
    expect(await client.getMatchIdsByPuuid('b', 5)).toEqual(['EUW1_2']);
  });

  it('spaces successive requests by minIntervalMs', async () => {
    const sleeps: number[] = [];
    const { client } = makeClient([ok([]), ok([])], { minIntervalMs: 1300, sleeps });
    await client.getMatchIdsByPuuid('a', 5);
    await client.getMatchIdsByPuuid('b', 5);
    expect(sleeps).toContain(1300);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/riot/client.test.ts`
Expected: FAIL — cannot resolve `src/riot/client.js`.

- [ ] **Step 3: Write `src/riot/client.ts`**

```ts
import type { LeagueEntry, RiotAccount, RiotMatch } from '../types/riot.js';

export class RiotApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
  ) {
    super(`Riot API responded ${status} on ${url}`);
    this.name = 'RiotApiError';
  }
}

/** Minimal fetch shape so tests can inject a scripted double. */
export type FetchFn = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export interface RiotClientOptions {
  apiKey: string;
  regional: string; // europe | americas | asia
  platform: string; // euw1 | na1 | ...
  /** Spacing between requests. 1300 ms keeps a worst case of ~92 req / 2 min,
   * under the 100 req / 2 min production app limit. */
  minIntervalMs?: number;
  fetchFn?: FetchFn;
  sleepFn?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const DEFAULT_RETRY_AFTER_SEC = 10;

/** Thin Riot API client. All requests are serialized through one promise
 * queue and spaced by minIntervalMs — the spec's "simple sleep" rate limit
 * strategy (CR5). One retry on 429 honoring Retry-After. */
export class RiotClient {
  private readonly apiKey: string;
  private readonly regionalBase: string;
  private readonly platformBase: string;
  private readonly minIntervalMs: number;
  private readonly fetchFn: FetchFn;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: RiotClientOptions) {
    this.apiKey = opts.apiKey;
    this.regionalBase = `https://${opts.regional}.api.riotgames.com`;
    this.platformBase = `https://${opts.platform}.api.riotgames.com`;
    this.minIntervalMs = opts.minIntervalMs ?? 1300;
    this.fetchFn = opts.fetchFn ?? (globalThis.fetch as unknown as FetchFn);
    this.sleepFn = opts.sleepFn ?? defaultSleep;
  }

  /** Returns null when the Riot ID does not exist. */
  async getAccountByRiotId(gameName: string, tagLine: string): Promise<RiotAccount | null> {
    const url = `${this.regionalBase}/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`;
    try {
      return await this.request<RiotAccount>(url);
    } catch (error) {
      if (error instanceof RiotApiError && error.status === 404) return null;
      throw error;
    }
  }

  getMatchIdsByPuuid(puuid: string, count: number): Promise<string[]> {
    return this.request<string[]>(
      `${this.regionalBase}/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids?start=0&count=${count}`,
    );
  }

  getMatch(matchId: string): Promise<RiotMatch> {
    return this.request<RiotMatch>(`${this.regionalBase}/lol/match/v5/matches/${encodeURIComponent(matchId)}`);
  }

  getLeagueEntriesByPuuid(puuid: string): Promise<LeagueEntry[]> {
    return this.request<LeagueEntry[]>(
      `${this.platformBase}/lol/league/v4/entries/by-puuid/${encodeURIComponent(puuid)}`,
    );
  }

  /** Serializes the call behind every pending request, then spaces the next
   * one by minIntervalMs. The caller's promise resolves without waiting for
   * the spacing sleep. */
  private request<T>(url: string): Promise<T> {
    const run = this.queue.then(() => this.doRequest<T>(url));
    this.queue = run.then(
      () => this.sleepFn(this.minIntervalMs),
      () => this.sleepFn(this.minIntervalMs),
    );
    return run;
  }

  private async doRequest<T>(url: string, retried = false): Promise<T> {
    const res = await this.fetchFn(url, { headers: { 'X-Riot-Token': this.apiKey } });
    if (res.status === 429 && !retried) {
      const retryAfterSec = Number(res.headers.get('Retry-After') ?? String(DEFAULT_RETRY_AFTER_SEC));
      await this.sleepFn((Number.isFinite(retryAfterSec) ? retryAfterSec : DEFAULT_RETRY_AFTER_SEC) * 1000);
      return this.doRequest<T>(url, true);
    }
    if (res.status !== 200) throw new RiotApiError(res.status, url);
    return (await res.json()) as T;
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/riot/client.test.ts`
Expected: PASS (11 tests).

- [ ] **Step 5: Write `scripts/smoke-riot.ts`** — manual Phase 0 validation against the real API (run by the user once their key is in `.env`):

```ts
/* Manual smoke check: npx tsx scripts/smoke-riot.ts "GameName#TAG"
 * Verifies the Riot API key, account lookup, match ids, and league entries. */
import 'dotenv/config';
import { loadConfig } from '../src/config/env.js';
import { RiotClient } from '../src/riot/client.js';
import { soloQueueElo } from '../src/scoring/elo.js';

const input = process.argv[2];
if (!input || !input.includes('#')) {
  console.error('Usage: npx tsx scripts/smoke-riot.ts "GameName#TAG"');
  process.exit(1);
}
const hash = input.lastIndexOf('#');
const gameName = input.slice(0, hash);
const tagLine = input.slice(hash + 1);

const config = loadConfig();
const riot = new RiotClient({
  apiKey: config.riotApiKey,
  regional: config.riotRegional,
  platform: config.riotPlatform,
  minIntervalMs: config.riotRequestIntervalMs,
});

const account = await riot.getAccountByRiotId(gameName, tagLine);
if (!account) {
  console.error(`Account not found: ${gameName}#${tagLine}`);
  process.exit(1);
}
console.log('account:', account);
const ids = await riot.getMatchIdsByPuuid(account.puuid, 5);
console.log('last match ids:', ids);
const entries = await riot.getLeagueEntriesByPuuid(account.puuid);
console.log('league entries:', entries);
console.log('solo queue elo value:', soloQueueElo(entries));
```

- [ ] **Step 6: Typecheck everything**

Run: `npm run typecheck`
Expected: exits 0.

- [ ] **Step 7: Commit**

```powershell
git add -A
git commit -m "feat: throttled Riot API client (account-v1, match-v5, league-v4)"
```

---

### Task 10: Database layer

**Files:**
- Create: `src/db/schema.ts`, `src/db/client.ts`, `src/db/players.ts`, `src/db/pollState.ts`, `src/db/matches.ts`, `src/db/config.ts`
- Test: `tests/db/db.test.ts` (pg-mem in-memory Postgres)

Note: `applySchema` itself is exercised on a real PostgreSQL at deploy time; in tests the schema is applied through pg-mem's documented multi-statement path (`db.public.none`). If pg-mem rejects a statement (it supports CREATE TABLE IF NOT EXISTS, REFERENCES … ON DELETE CASCADE, ON CONFLICT, JSONB, TIMESTAMPTZ/now()), simplify the schema SQL rather than the production behavior — and re-verify against real Postgres in Phase 5.

- [ ] **Step 1: Write the failing tests** — `tests/db/db.test.ts`:

```ts
import { beforeEach, describe, expect, it } from 'vitest';
import { newDb } from 'pg-mem';
import type { DbPool } from '../../src/db/client.js';
import { SCHEMA_SQL } from '../../src/db/schema.js';
import { listPlayers, removePlayer, upsertPlayer } from '../../src/db/players.js';
import { getLastMatchId, upsertPollState } from '../../src/db/pollState.js';
import { isMatchProcessed, markMatchProcessed } from '../../src/db/matches.js';
import { getConfigValue, setConfigValue } from '../../src/db/config.js';

function makePool(): DbPool {
  const db = newDb();
  db.public.none(SCHEMA_SQL);
  const { Pool } = db.adapters.createPg();
  return new Pool() as unknown as DbPool;
}

const fred = { discordId: 'd1', riotId: 'Fred#EUW', puuid: 'puuid-fred' };

describe('players', () => {
  let pool: DbPool;
  beforeEach(() => {
    pool = makePool();
  });

  it('inserts and lists players', async () => {
    await upsertPlayer(pool, fred);
    await upsertPlayer(pool, { discordId: 'd2', riotId: 'Alice#EUW', puuid: 'puuid-alice' });
    const players = await listPlayers(pool);
    expect(players).toHaveLength(2);
    expect(players.map((p) => p.riotId)).toContain('Fred#EUW');
  });

  it('re-registering the same discord user replaces their riot account', async () => {
    await upsertPlayer(pool, fred);
    await upsertPlayer(pool, { ...fred, riotId: 'FredSmurf#EUW', puuid: 'puuid-smurf' });
    const players = await listPlayers(pool);
    expect(players).toHaveLength(1);
    expect(players[0]).toMatchObject({ discordId: 'd1', riotId: 'FredSmurf#EUW', puuid: 'puuid-smurf' });
  });

  it('rejects two discord users on the same riot account (unique puuid)', async () => {
    await upsertPlayer(pool, fred);
    await expect(upsertPlayer(pool, { ...fred, discordId: 'd2' })).rejects.toThrow();
  });

  it('removePlayer reports whether a row was deleted', async () => {
    await upsertPlayer(pool, fred);
    expect(await removePlayer(pool, 'd1')).toBe(true);
    expect(await removePlayer(pool, 'd1')).toBe(false);
  });
});

describe('poll state', () => {
  let pool: DbPool;
  beforeEach(async () => {
    pool = makePool();
    await upsertPlayer(pool, fred);
  });

  it('distinguishes "never polled" from "polled with empty history"', async () => {
    expect(await getLastMatchId(pool, 'puuid-fred')).toEqual({ exists: false, lastMatchId: null });
    await upsertPollState(pool, 'puuid-fred', null);
    expect(await getLastMatchId(pool, 'puuid-fred')).toEqual({ exists: true, lastMatchId: null });
  });

  it('stores and updates the watermark', async () => {
    await upsertPollState(pool, 'puuid-fred', 'EUW1_1');
    expect((await getLastMatchId(pool, 'puuid-fred')).lastMatchId).toBe('EUW1_1');
    await upsertPollState(pool, 'puuid-fred', 'EUW1_2');
    expect((await getLastMatchId(pool, 'puuid-fred')).lastMatchId).toBe('EUW1_2');
  });

  it('cascades on player removal', async () => {
    await upsertPollState(pool, 'puuid-fred', 'EUW1_1');
    await removePlayer(pool, 'd1');
    expect((await getLastMatchId(pool, 'puuid-fred')).exists).toBe(false);
  });
});

describe('processed matches', () => {
  let pool: DbPool;
  beforeEach(() => {
    pool = makePool();
  });

  it('marks and detects processed matches', async () => {
    expect(await isMatchProcessed(pool, 'EUW1_1')).toBe(false);
    await markMatchProcessed(pool, 'EUW1_1', 'completed', { matchId: 'EUW1_1' });
    expect(await isMatchProcessed(pool, 'EUW1_1')).toBe(true);
  });

  it('marking twice is idempotent', async () => {
    await markMatchProcessed(pool, 'EUW1_1', 'skipped');
    await markMatchProcessed(pool, 'EUW1_1', 'skipped');
    expect(await isMatchProcessed(pool, 'EUW1_1')).toBe(true);
  });
});

describe('bot config', () => {
  let pool: DbPool;
  beforeEach(() => {
    pool = makePool();
  });

  it('returns null for an unset key, then upserts', async () => {
    expect(await getConfigValue(pool, 'output_channel_id')).toBeNull();
    await setConfigValue(pool, 'output_channel_id', '111');
    expect(await getConfigValue(pool, 'output_channel_id')).toBe('111');
    await setConfigValue(pool, 'output_channel_id', '222');
    expect(await getConfigValue(pool, 'output_channel_id')).toBe('222');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/db/db.test.ts`
Expected: FAIL — cannot resolve `src/db/schema.js`.

- [ ] **Step 3: Write `src/db/schema.ts`**

```ts
/** Idempotent schema, applied at every startup (CREATE TABLE IF NOT EXISTS).
 * PostgreSQL is the source of truth for poll state — survives crashes and
 * restarts (root causes CR2/CR3 in the architecture doc). */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS players (
  discord_id TEXT PRIMARY KEY,
  riot_id    TEXT NOT NULL,
  puuid      TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS player_poll_state (
  puuid           TEXT PRIMARY KEY REFERENCES players(puuid) ON DELETE CASCADE,
  last_match_id   TEXT,
  last_checked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS processed_matches (
  match_id     TEXT PRIMARY KEY,
  status       TEXT NOT NULL,
  result_json  JSONB,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bot_config (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;
```

- [ ] **Step 4: Write `src/db/client.ts`**

```ts
import pg from 'pg';
import { SCHEMA_SQL } from './schema.js';

export type DbPool = pg.Pool;

export function createPool(databaseUrl: string): DbPool {
  return new pg.Pool({ connectionString: databaseUrl });
}

export async function applySchema(pool: DbPool): Promise<void> {
  await pool.query(SCHEMA_SQL);
}
```

- [ ] **Step 5: Write `src/db/players.ts`**

```ts
import type { RegisteredPlayer } from '../types/domain.js';
import type { DbPool } from './client.js';

export async function upsertPlayer(pool: DbPool, player: RegisteredPlayer): Promise<void> {
  await pool.query(
    `INSERT INTO players (discord_id, riot_id, puuid) VALUES ($1, $2, $3)
     ON CONFLICT (discord_id) DO UPDATE SET riot_id = EXCLUDED.riot_id, puuid = EXCLUDED.puuid`,
    [player.discordId, player.riotId, player.puuid],
  );
}

export async function removePlayer(pool: DbPool, discordId: string): Promise<boolean> {
  const res = await pool.query('DELETE FROM players WHERE discord_id = $1', [discordId]);
  return (res.rowCount ?? 0) > 0;
}

export async function listPlayers(pool: DbPool): Promise<RegisteredPlayer[]> {
  const res = await pool.query('SELECT discord_id, riot_id, puuid FROM players ORDER BY created_at, discord_id');
  return res.rows.map((row: { discord_id: string; riot_id: string; puuid: string }) => ({
    discordId: row.discord_id,
    riotId: row.riot_id,
    puuid: row.puuid,
  }));
}
```

- [ ] **Step 6: Write `src/db/pollState.ts`**

```ts
import type { DbPool } from './client.js';

export interface PollState {
  exists: boolean;
  lastMatchId: string | null;
}

/** exists=false means this player was never polled (first-poll baseline case). */
export async function getLastMatchId(pool: DbPool, puuid: string): Promise<PollState> {
  const res = await pool.query('SELECT last_match_id FROM player_poll_state WHERE puuid = $1', [puuid]);
  if (res.rowCount === 0) return { exists: false, lastMatchId: null };
  return { exists: true, lastMatchId: res.rows[0].last_match_id as string | null };
}

export async function upsertPollState(pool: DbPool, puuid: string, lastMatchId: string | null): Promise<void> {
  await pool.query(
    `INSERT INTO player_poll_state (puuid, last_match_id, last_checked_at) VALUES ($1, $2, now())
     ON CONFLICT (puuid) DO UPDATE SET last_match_id = EXCLUDED.last_match_id, last_checked_at = now()`,
    [puuid, lastMatchId],
  );
}
```

- [ ] **Step 7: Write `src/db/matches.ts`**

```ts
import type { DbPool } from './client.js';

export type MatchStatus = 'completed' | 'skipped';

export async function isMatchProcessed(pool: DbPool, matchId: string): Promise<boolean> {
  const res = await pool.query('SELECT 1 FROM processed_matches WHERE match_id = $1', [matchId]);
  return (res.rowCount ?? 0) > 0;
}

export async function markMatchProcessed(
  pool: DbPool,
  matchId: string,
  status: MatchStatus,
  result?: unknown,
): Promise<void> {
  await pool.query(
    `INSERT INTO processed_matches (match_id, status, result_json) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (match_id) DO NOTHING`,
    [matchId, status, result === undefined ? null : JSON.stringify(result)],
  );
}
```

- [ ] **Step 8: Write `src/db/config.ts`**

```ts
import type { DbPool } from './client.js';

export async function getConfigValue(pool: DbPool, key: string): Promise<string | null> {
  const res = await pool.query('SELECT value FROM bot_config WHERE key = $1', [key]);
  if (res.rowCount === 0) return null;
  return res.rows[0].value as string;
}

export async function setConfigValue(pool: DbPool, key: string, value: string): Promise<void> {
  await pool.query(
    `INSERT INTO bot_config (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value],
  );
}
```

- [ ] **Step 9: Run tests to verify they pass**

Run: `npx vitest run tests/db/db.test.ts`
Expected: PASS (10 tests). If pg-mem chokes on `$3::jsonb`, replace the cast with a plain `$3` parameter (pg serializes JSON strings into jsonb columns fine) and re-run.

- [ ] **Step 10: Commit**

```powershell
git add -A
git commit -m "feat: postgres layer (players, poll state, processed matches, bot config)"
```

---

### Task 11: Constants + poller + scheduler

> **Post-review design fix (applied on the branch, diverges from Step 4 below):**
> the plan's `pollOnce` advanced each player's watermark inside the per-player
> loop, before candidate processing. A transient `getMatch`/league/`onResult`
> failure then left the match unprocessed while every watermark had already
> moved past it — the watermark diff being the only discovery channel, the
> match was lost forever and the "retried next cycle" comment was false.
> The shipped poller defers each player's watermark advance until every
> candidate id that player surfaced has reached a terminal processed state
> (completed/skipped). Two rediscovery tests (fetch failure, post failure) pin
> the retry contract.

**Files:**
- Create: `src/config/constants.ts`
- Create: `src/polling/poller.ts`
- Create: `src/polling/scheduler.ts`
- Test: `tests/polling/poller.test.ts`
- Test: `tests/polling/scheduler.test.ts`

- [ ] **Step 1: Write `src/config/constants.ts`**

```ts
/** Summoner's Rift PvP queues where a 5-stack is possible/meaningful:
 * 400 normal draft, 420 ranked solo (cannot be a 5-stack, harmless),
 * 430 normal blind (legacy), 440 ranked flex, 490 quickplay, 700 clash. */
export const TRACKED_QUEUE_IDS: ReadonlySet<number> = new Set([400, 420, 430, 440, 490, 700]);

/** Games shorter than this are remakes — skipped. */
export const MIN_GAME_DURATION_SEC = 300;

/** How many recent match ids to fetch per player per poll cycle. */
export const MATCH_IDS_COUNT = 5;

/** bot_config key holding the Discord channel where results are posted. */
export const OUTPUT_CHANNEL_KEY = 'output_channel_id';
```

- [ ] **Step 2: Write the failing poller tests** — `tests/polling/poller.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { loadWeights } from '../../src/config/weights.js';
import { Poller, findFiveStackTeam, type PollerOptions, type PollerRiot, type PollerStore } from '../../src/polling/poller.js';
import type { MatchResult, RegisteredPlayer } from '../../src/types/domain.js';
import type { LeagueEntry, RiotMatch } from '../../src/types/riot.js';
import { makeMatch } from '../fixtures/match.js';

const weights = loadWeights('config/weights.json');

const FIVE_PLAYERS: RegisteredPlayer[] = ['p1', 'p2', 'p3', 'p4', 'p5'].map((puuid) => ({
  discordId: `d-${puuid}`,
  riotId: `${puuid.toUpperCase()}#EUW`,
  puuid,
}));

/** In-memory PollerStore. */
function makeStore(players: RegisteredPlayer[]) {
  const pollState = new Map<string, string | null>();
  const processed = new Map<string, string>();
  const store: PollerStore = {
    listPlayers: () => Promise.resolve(players),
    getLastMatchId: (puuid) =>
      Promise.resolve(
        pollState.has(puuid)
          ? { exists: true, lastMatchId: pollState.get(puuid) ?? null }
          : { exists: false, lastMatchId: null },
      ),
    upsertPollState: (puuid, lastMatchId) => {
      pollState.set(puuid, lastMatchId);
      return Promise.resolve();
    },
    isMatchProcessed: (matchId) => Promise.resolve(processed.has(matchId)),
    markMatchProcessed: (matchId, status) => {
      processed.set(matchId, status);
      return Promise.resolve();
    },
  };
  return { store, pollState, processed };
}

function makeRiot(opts: {
  idsByPuuid?: Record<string, string[]>;
  matches?: Record<string, RiotMatch>;
  leagueError?: boolean;
  matchError?: boolean;
}) {
  const getMatchIdsByPuuid = vi.fn((puuid: string) => Promise.resolve(opts.idsByPuuid?.[puuid] ?? []));
  const getMatch = vi.fn((matchId: string) => {
    if (opts.matchError) return Promise.reject(new Error('riot down'));
    const match = opts.matches?.[matchId];
    return match ? Promise.resolve(match) : Promise.reject(new Error(`no fixture for ${matchId}`));
  });
  const getLeagueEntriesByPuuid = vi.fn(() =>
    opts.leagueError
      ? Promise.reject(new Error('league down'))
      : Promise.resolve([
          { queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', leaguePoints: 50, wins: 1, losses: 1 } satisfies LeagueEntry,
        ]),
  );
  const riot: PollerRiot = { getMatchIdsByPuuid, getMatch, getLeagueEntriesByPuuid };
  return { riot, getMatchIdsByPuuid, getMatch, getLeagueEntriesByPuuid };
}

const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function makePoller(over: Partial<PollerOptions> & Pick<PollerOptions, 'riot' | 'store'>) {
  const onResult = vi.fn((_r: MatchResult, _m: RiotMatch) => Promise.resolve());
  const poller = new Poller({
    weights,
    trackedQueueIds: new Set([400, 420, 430, 440, 490, 700]),
    minGameDurationSec: 300,
    matchIdsCount: 5,
    onResult,
    logger: silentLogger,
    ...over,
  });
  return { poller, onResult };
}

describe('findFiveStackTeam', () => {
  it('finds the team with exactly 5 registered players', () => {
    const match = makeMatch();
    expect(findFiveStackTeam(match, new Set(['p1', 'p2', 'p3', 'p4', 'p5']))).toBe(100);
    expect(findFiveStackTeam(match, new Set(['e1', 'e2', 'e3', 'e4', 'e5']))).toBe(200);
  });

  it('returns null when only 4 registered players are on a team', () => {
    const match = makeMatch();
    expect(findFiveStackTeam(match, new Set(['p1', 'p2', 'p3', 'p4']))).toBeNull();
    expect(findFiveStackTeam(match, new Set(['p1', 'p2', 'p3', 'p4', 'e5']))).toBeNull();
  });
});

describe('Poller.pollOnce', () => {
  it('does nothing with fewer than 5 registered players', async () => {
    const { store } = makeStore(FIVE_PLAYERS.slice(0, 4));
    const { riot, getMatchIdsByPuuid } = makeRiot({});
    const { poller } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(getMatchIdsByPuuid).not.toHaveBeenCalled();
  });

  it('first poll baselines the watermark without processing history', async () => {
    const { store, pollState } = makeStore(FIVE_PLAYERS);
    const { riot, getMatch } = makeRiot({ idsByPuuid: { p1: ['EUW1_9', 'EUW1_8'] } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(pollState.get('p1')).toBe('EUW1_9');
    expect(pollState.get('p2')).toBeNull(); // empty history -> null watermark, row exists
    expect(getMatch).not.toHaveBeenCalled();
    expect(onResult).not.toHaveBeenCalled();
  });

  it('processes a new 5-stack match end-to-end and advances watermarks', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const ids = { p1: ['EUW1_100', 'EUW1_99'], p2: ['EUW1_100', 'EUW1_99'], p3: ['EUW1_100', 'EUW1_99'], p4: ['EUW1_100', 'EUW1_99'], p5: ['EUW1_100', 'EUW1_99'] };
    const { riot, getMatch } = makeRiot({ idsByPuuid: ids, matches: { EUW1_100: match } });
    const { poller, onResult } = makePoller({ riot, store });

    await poller.pollOnce();

    expect(getMatch).toHaveBeenCalledTimes(1); // candidates deduped across 5 players
    expect(onResult).toHaveBeenCalledTimes(1);
    const result = onResult.mock.calls[0]?.[0] as MatchResult;
    expect(result.matchId).toBe('EUW1_100');
    expect(result.teamId).toBe(100);
    expect(processed.get('EUW1_100')).toBe('completed');
    expect(pollState.get('p1')).toBe('EUW1_100');
  });

  it('skips an already-processed match without refetching it', async () => {
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    pollState.set('p1', 'EUW1_99');
    for (const p of FIVE_PLAYERS.slice(1)) pollState.set(p.puuid, 'EUW1_100');
    processed.set('EUW1_100', 'completed');
    const { riot, getMatch } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(getMatch).not.toHaveBeenCalled();
    expect(onResult).not.toHaveBeenCalled();
  });

  it('marks non-tracked queues as skipped', async () => {
    const aram = makeMatch({ matchId: 'EUW1_100', queueId: 450 });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: aram } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(processed.get('EUW1_100')).toBe('skipped');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('marks remakes (short games) as skipped', async () => {
    const remake = makeMatch({ matchId: 'EUW1_100', gameDuration: 180 });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: remake } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(processed.get('EUW1_100')).toBe('skipped');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('marks non-5-stack matches as skipped (only 4 registered in the game)', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    // 5th registered player is someone NOT in this match
    const players = [...FIVE_PLAYERS.slice(0, 4), { discordId: 'd-x', riotId: 'X#EUW', puuid: 'someone-else' }];
    const { store, pollState, processed } = makeStore(players);
    for (const p of players) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: match } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(processed.get('EUW1_100')).toBe('skipped');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('marks matches with broken teamPosition as skipped (permanent data issue)', async () => {
    const broken = makeMatch({ matchId: 'EUW1_100', overrides: { e3: { teamPosition: '' } } });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: broken } });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(processed.get('EUW1_100')).toBe('skipped');
    expect(onResult).not.toHaveBeenCalled();
  });

  it('leaves the match unprocessed on transient API errors (retried next cycle)', async () => {
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matchError: true });
    const { poller, onResult } = makePoller({ riot, store });
    await expect(poller.pollOnce()).resolves.toBeUndefined(); // never throws
    expect(processed.has('EUW1_100')).toBe(false);
    expect(onResult).not.toHaveBeenCalled();
  });

  it('treats league lookup failures as unranked and still completes', async () => {
    const match = makeMatch({ matchId: 'EUW1_100' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const { riot } = makeRiot({ idsByPuuid: { p1: ['EUW1_100', 'EUW1_99'] }, matches: { EUW1_100: match }, leagueError: true });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(processed.get('EUW1_100')).toBe('completed');
  });

  it('takes the whole id list as new when the watermark fell off the page', async () => {
    const match = makeMatch({ matchId: 'EUW1_104' });
    const { store, pollState, processed } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    // p1 played 5+ games since last poll; EUW1_99 no longer in the page
    const ids = { p1: ['EUW1_104', 'EUW1_103', 'EUW1_102', 'EUW1_101', 'EUW1_100'] };
    const matches: Record<string, RiotMatch> = {
      EUW1_100: makeMatch({ matchId: 'EUW1_100', queueId: 450 }),
      EUW1_101: makeMatch({ matchId: 'EUW1_101', queueId: 450 }),
      EUW1_102: makeMatch({ matchId: 'EUW1_102', queueId: 450 }),
      EUW1_103: makeMatch({ matchId: 'EUW1_103', queueId: 450 }),
      EUW1_104: match,
    };
    const { riot, getMatch } = makeRiot({ idsByPuuid: ids, matches });
    const { poller, onResult } = makePoller({ riot, store });
    await poller.pollOnce();
    expect(getMatch).toHaveBeenCalledTimes(5);
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(processed.get('EUW1_104')).toBe('completed');
  });

  it('continues polling other players when one id fetch fails', async () => {
    const { store, pollState } = makeStore(FIVE_PLAYERS);
    for (const p of FIVE_PLAYERS) pollState.set(p.puuid, 'EUW1_99');
    const getMatchIdsByPuuid = vi.fn((puuid: string) =>
      puuid === 'p1' ? Promise.reject(new Error('boom')) : Promise.resolve(['EUW1_99']),
    );
    const riot: PollerRiot = {
      getMatchIdsByPuuid,
      getMatch: vi.fn(),
      getLeagueEntriesByPuuid: vi.fn(),
    };
    const { poller } = makePoller({ riot, store });
    await expect(poller.pollOnce()).resolves.toBeUndefined();
    expect(getMatchIdsByPuuid).toHaveBeenCalledTimes(5);
    expect(pollState.get('p2')).toBe('EUW1_99'); // others unaffected
  });
});
```

- [ ] **Step 3: Run poller tests to verify they fail**

Run: `npx vitest run tests/polling/poller.test.ts`
Expected: FAIL — cannot resolve `src/polling/poller.js`.

- [ ] **Step 4: Write `src/polling/poller.ts`**

```ts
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
```

- [ ] **Step 5: Run poller tests to verify they pass**

Run: `npx vitest run tests/polling/poller.test.ts`
Expected: PASS (13 tests).

- [ ] **Step 6: Write the failing scheduler tests** — `tests/polling/scheduler.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import { createTick } from '../../src/polling/scheduler.js';

const silentLogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('createTick', () => {
  it('skips overlapping runs while a poll is in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pollOnce = vi.fn(() => gate);
    const tick = createTick({ pollOnce }, silentLogger);

    const first = tick();
    const second = tick(); // should be skipped: first still running
    await second;
    expect(pollOnce).toHaveBeenCalledTimes(1);

    release();
    await first;
    await tick(); // runs again after the first completed
    expect(pollOnce).toHaveBeenCalledTimes(2);
  });

  it('swallows and logs poll errors', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const pollOnce = vi.fn(() => Promise.reject(new Error('boom')));
    const tick = createTick({ pollOnce }, logger);
    await expect(tick()).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
    await tick(); // not stuck in "running" state after an error
    expect(pollOnce).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 7: Run scheduler tests to verify they fail**

Run: `npx vitest run tests/polling/scheduler.test.ts`
Expected: FAIL — cannot resolve `src/polling/scheduler.js`.

- [ ] **Step 8: Write `src/polling/scheduler.ts`**

```ts
import cron from 'node-cron';
import type { Logger } from './poller.js';

interface Pollable {
  pollOnce(): Promise<void>;
}

/** Tick function with an overlap guard: if the previous cycle is still
 * running, the new tick is skipped (slow cycles must not stack). */
export function createTick(poller: Pollable, logger: Logger = console): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) {
      logger.warn('previous poll cycle still running, skipping this tick');
      return;
    }
    running = true;
    try {
      await poller.pollOnce();
    } catch (error) {
      logger.error('poll cycle failed', error);
    } finally {
      running = false;
    }
  };
}

export function startPolling(
  poller: Pollable,
  intervalMinutes: number,
  logger: Logger = console,
): { stop(): void } {
  const tick = createTick(poller, logger);
  const task = cron.schedule(`*/${intervalMinutes} * * * *`, () => {
    void tick();
  });
  return {
    stop: () => {
      task.stop();
    },
  };
}
```

- [ ] **Step 9: Run scheduler tests to verify they pass**

Run: `npx vitest run tests/polling/scheduler.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 10: Commit**

```powershell
git add -A
git commit -m "feat: poll cycle with 5-stack detection, dedup, and cron scheduler"
```

---

### Task 12: Discord command handlers (pure logic)

**Files:**
- Create: `src/discord/commands.ts`
- Test: `tests/discord/commands.test.ts`

Handlers are pure functions over an injected `CommandDeps` and return the reply string — no discord.js objects, fully unit-testable. All replies are in French.

- [ ] **Step 1: Write the failing tests** — `tests/discord/commands.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import {
  handlePlayers,
  handleRegister,
  handleSetChannel,
  handleUnregister,
  parseRiotId,
  type CommandDeps,
} from '../../src/discord/commands.js';
import type { RegisteredPlayer } from '../../src/types/domain.js';

function makeDeps(over: {
  account?: { puuid: string; gameName: string; tagLine: string } | null;
  players?: RegisteredPlayer[];
  removed?: boolean;
  upsertError?: unknown;
} = {}): CommandDeps {
  return {
    riot: {
      getAccountByRiotId: vi.fn(() => Promise.resolve(over.account ?? null)),
    },
    store: {
      upsertPlayer: vi.fn(() => (over.upsertError ? Promise.reject(over.upsertError) : Promise.resolve())),
      removePlayer: vi.fn(() => Promise.resolve(over.removed ?? false)),
      listPlayers: vi.fn(() => Promise.resolve(over.players ?? [])),
      setConfigValue: vi.fn(() => Promise.resolve()),
    },
  };
}

describe('parseRiotId', () => {
  it('splits on the last #', () => {
    expect(parseRiotId('Faker#KR1')).toEqual({ gameName: 'Faker', tagLine: 'KR1' });
    expect(parseRiotId('Hide on bush#KR1')).toEqual({ gameName: 'Hide on bush', tagLine: 'KR1' });
    expect(parseRiotId('A#B#C')).toEqual({ gameName: 'A#B', tagLine: 'C' });
  });

  it('rejects malformed inputs', () => {
    expect(parseRiotId('nohash')).toBeNull();
    expect(parseRiotId('#TAG')).toBeNull();
    expect(parseRiotId('Name#')).toBeNull();
    expect(parseRiotId('  #  ')).toBeNull();
  });
});

describe('handleRegister', () => {
  it('registers a player using the API casing of their riot id', async () => {
    const deps = makeDeps({ account: { puuid: 'uuid-1', gameName: 'Faker', tagLine: 'KR1' } });
    const reply = await handleRegister(deps, 'discord-1', 'faker#kr1');
    expect(deps.store.upsertPlayer).toHaveBeenCalledWith({
      discordId: 'discord-1',
      riotId: 'Faker#KR1',
      puuid: 'uuid-1',
    });
    expect(reply).toContain('Faker#KR1');
    expect(reply).toContain('✅');
  });

  it('rejects an invalid format without calling the API', async () => {
    const deps = makeDeps();
    const reply = await handleRegister(deps, 'discord-1', 'pas-de-tag');
    expect(reply).toContain('❌');
    expect(deps.riot.getAccountByRiotId).not.toHaveBeenCalled();
  });

  it('reports an unknown account', async () => {
    const deps = makeDeps({ account: null });
    const reply = await handleRegister(deps, 'discord-1', 'Ghost#EUW');
    expect(reply).toContain('introuvable');
    expect(deps.store.upsertPlayer).not.toHaveBeenCalled();
  });

  it('reports a riot account already registered by someone else (unique violation)', async () => {
    const deps = makeDeps({
      account: { puuid: 'uuid-1', gameName: 'Faker', tagLine: 'KR1' },
      upsertError: Object.assign(new Error('dup'), { code: '23505' }),
    });
    const reply = await handleRegister(deps, 'discord-2', 'Faker#KR1');
    expect(reply).toContain('déjà enregistré');
  });

  it('rethrows unexpected store errors', async () => {
    const deps = makeDeps({
      account: { puuid: 'uuid-1', gameName: 'Faker', tagLine: 'KR1' },
      upsertError: new Error('db down'),
    });
    await expect(handleRegister(deps, 'discord-1', 'Faker#KR1')).rejects.toThrow('db down');
  });
});

describe('handleUnregister', () => {
  it('confirms removal', async () => {
    const reply = await handleUnregister(makeDeps({ removed: true }), 'discord-1');
    expect(reply).toContain('✅');
  });

  it('tells the user when they were not registered', async () => {
    const reply = await handleUnregister(makeDeps({ removed: false }), 'discord-1');
    expect(reply).toContain("n'es pas");
  });
});

describe('handlePlayers', () => {
  it('lists riot ids with discord mentions', async () => {
    const players = [
      { discordId: 'd1', riotId: 'Fred#EUW', puuid: 'p1' },
      { discordId: 'd2', riotId: 'Alice#EUW', puuid: 'p2' },
    ];
    const reply = await handlePlayers(makeDeps({ players }));
    expect(reply).toContain('Fred#EUW');
    expect(reply).toContain('<@d2>');
    expect(reply).toContain('2');
  });

  it('handles the empty pool', async () => {
    const reply = await handlePlayers(makeDeps({ players: [] }));
    expect(reply).toContain('/register');
  });
});

describe('handleSetChannel', () => {
  it('persists the channel id and confirms with a channel mention', async () => {
    const deps = makeDeps();
    const reply = await handleSetChannel(deps, 'chan-42');
    expect(deps.store.setConfigValue).toHaveBeenCalledWith('output_channel_id', 'chan-42');
    expect(reply).toContain('<#chan-42>');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/discord/commands.test.ts`
Expected: FAIL — cannot resolve `src/discord/commands.js`.

- [ ] **Step 3: Write `src/discord/commands.ts`**

```ts
import { OUTPUT_CHANNEL_KEY } from '../config/constants.js';
import type { RegisteredPlayer } from '../types/domain.js';
import type { RiotAccount } from '../types/riot.js';

export interface CommandDeps {
  riot: {
    getAccountByRiotId(gameName: string, tagLine: string): Promise<RiotAccount | null>;
  };
  store: {
    upsertPlayer(player: RegisteredPlayer): Promise<void>;
    removePlayer(discordId: string): Promise<boolean>;
    listPlayers(): Promise<RegisteredPlayer[]>;
    setConfigValue(key: string, value: string): Promise<void>;
  };
}

/** Splits "GameName#TAG" on the last '#'. Returns null when malformed. */
export function parseRiotId(input: string): { gameName: string; tagLine: string } | null {
  const hash = input.lastIndexOf('#');
  if (hash === -1) return null;
  const gameName = input.slice(0, hash).trim();
  const tagLine = input.slice(hash + 1).trim();
  if (!gameName || !tagLine) return null;
  return { gameName, tagLine };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

export async function handleRegister(deps: CommandDeps, discordId: string, riotIdInput: string): Promise<string> {
  const parsed = parseRiotId(riotIdInput);
  if (!parsed) {
    return '❌ Format invalide. Utilise `Pseudo#TAG` (ex: `Faker#KR1`).';
  }
  const account = await deps.riot.getAccountByRiotId(parsed.gameName, parsed.tagLine);
  if (!account) {
    return `❌ Compte Riot introuvable : \`${parsed.gameName}#${parsed.tagLine}\`. Vérifie le pseudo et le tag.`;
  }
  const riotId = `${account.gameName}#${account.tagLine}`;
  try {
    await deps.store.upsertPlayer({ discordId, riotId, puuid: account.puuid });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return `❌ **${riotId}** est déjà enregistré par un autre joueur.`;
    }
    throw error;
  }
  return `✅ **${riotId}** enregistré ! Tes parties en 5-stack seront trackées.`;
}

export async function handleUnregister(deps: CommandDeps, discordId: string): Promise<string> {
  const removed = await deps.store.removePlayer(discordId);
  if (!removed) {
    return "Tu n'es pas enregistré. Utilise `/register` pour rejoindre le pool.";
  }
  return '✅ Tu as été retiré du pool de tracking.';
}

export async function handlePlayers(deps: CommandDeps): Promise<string> {
  const players = await deps.store.listPlayers();
  if (players.length === 0) {
    return 'Aucun joueur enregistré. Utilise `/register Pseudo#TAG` pour rejoindre le pool !';
  }
  const lines = players.map((p) => `• **${p.riotId}** — <@${p.discordId}>`);
  return `**${players.length} joueur(s) dans le pool** (il en faut 5 dans la même équipe pour déclencher l'analyse) :\n${lines.join('\n')}`;
}

export async function handleSetChannel(deps: CommandDeps, channelId: string): Promise<string> {
  await deps.store.setConfigValue(OUTPUT_CHANNEL_KEY, channelId);
  return `✅ Les résultats des 5-stacks seront postés dans <#${channelId}>.`;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/discord/commands.test.ts`
Expected: PASS (12 tests).

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: discord command handlers (register, unregister, players, setchannel)"
```

---

### Task 13: Discord embeds

**Files:**
- Create: `src/discord/embeds.ts`
- Test: `tests/discord/embeds.test.ts`

- [ ] **Step 1: Write the failing tests** — `tests/discord/embeds.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { loadWeights } from '../../src/config/weights.js';
import { scoreMatch } from '../../src/scoring/pipeline.js';
import {
  buildGapAwardEmbed,
  buildMvpEmbed,
  buildRecapEmbed,
  formatPct,
  topCriteria,
} from '../../src/discord/embeds.js';
import { flatElo, makeMatch } from '../fixtures/match.js';

const weights = loadWeights('config/weights.json');

/** p1 (TOP) dominates, p4 (BOTTOM) is stomped — same shape as the pipeline test. */
function makeResult(win = true) {
  const match = makeMatch({
    overrides: {
      p1: {
        totalMinionsKilled: 230,
        neutralMinionsKilled: 20,
        goldEarned: 13000,
        champExperience: 15000,
        firstTowerKill: true,
        challenges: { killParticipation: 0.7, teamDamagePercentage: 0.3, turretPlatesTaken: 4 },
      },
      e1: { totalMinionsKilled: 130, neutralMinionsKilled: 20, goldEarned: 9000, champExperience: 11000 },
      p4: { totalMinionsKilled: 100, neutralMinionsKilled: 20, goldEarned: 8000 },
      e4: { totalMinionsKilled: 230, neutralMinionsKilled: 20, goldEarned: 13000 },
    },
  });
  return scoreMatch(match, win ? 100 : 200, flatElo(match), weights);
}

describe('formatPct', () => {
  it('formats signed percentages', () => {
    expect(formatPct(0.2345)).toBe('+23%');
    expect(formatPct(-0.18)).toBe('-18%');
    expect(formatPct(0)).toBe('+0%');
  });
});

describe('topCriteria', () => {
  it('returns the top contributors by weighted value', () => {
    const result = makeResult();
    const best = topCriteria(result.mvp, 'best', 3);
    expect(best).toHaveLength(3);
    expect(best[0]!.weighted).toBeGreaterThanOrEqual(best[1]!.weighted);
    const worst = topCriteria(result.gapAward, 'worst', 3);
    expect(worst[0]!.weighted).toBeLessThanOrEqual(worst[1]!.weighted);
  });
});

describe('embeds', () => {
  it('MVP embed: green, trophy, player name, French role label, gap value', () => {
    const result = makeResult();
    const embed = buildMvpEmbed(result).toJSON();
    expect(embed.color).toBe(0x57f287);
    expect(embed.title).toContain('🏆');
    expect(embed.title).toContain('P1'); // riotIdGameName of p1 in the fixture
    expect(embed.title).toContain('Top');
    expect(embed.description).toContain(formatPct(result.mvp.totalGap));
    expect(embed.fields?.[0]?.name).toContain('dominants');
  });

  it('Gap Award embed: red, skull, gapped player and opponent named', () => {
    const result = makeResult();
    const embed = buildGapAwardEmbed(result).toJSON();
    expect(embed.color).toBe(0xed4245);
    expect(embed.title).toContain('💀');
    expect(embed.title).toContain('P4');
    expect(embed.title).toContain('ADC');
    expect(embed.description).toContain('E4');
  });

  it('recap embed: 5 lines sorted by gap desc, win label, footer with match id and duration', () => {
    const result = makeResult();
    const embed = buildRecapEmbed(result).toJSON();
    const lines = embed.description!.split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('🏆');
    expect(lines[4]).toContain('💀');
    expect(embed.title).toContain('Victoire');
    expect(embed.footer?.text).toContain('EUW1_1000000001');
    expect(embed.footer?.text).toContain('30 min');
  });

  it('recap embed shows a loss for the losing team', () => {
    const result = makeResult(false);
    const embed = buildRecapEmbed(result).toJSON();
    expect(embed.title).toContain('Défaite');
    expect(embed.color).toBe(0xed4245);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/discord/embeds.test.ts`
Expected: FAIL — cannot resolve `src/discord/embeds.js`.

- [ ] **Step 3: Write `src/discord/embeds.ts`**

```ts
import { EmbedBuilder } from 'discord.js';
import type { CriterionGap, GapScore, MatchResult, Role } from '../types/domain.js';

const GREEN = 0x57f287;
const RED = 0xed4245;

export const CRITERION_LABELS: Record<string, string> = {
  csDiff: 'CS',
  goldDiff: 'Or',
  xpDiff: 'XP',
  turretsPlates: 'Tourelles/Plates',
  firstTower: '1ère tourelle',
  killParticipation: 'Kill participation',
  damageShare: 'Part des dégâts',
  visionScore: 'Vision',
  peakElo: 'Elo',
};

export const ROLE_LABELS: Record<Role, string> = {
  TOP: 'Top',
  JUNGLE: 'Jungle',
  MIDDLE: 'Mid',
  BOTTOM: 'ADC',
  UTILITY: 'Support',
};

export function formatPct(value: number): string {
  const pct = Math.round(value * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

/** Top contributing criteria by weighted impact (best = dominant, worst = gapped). */
export function topCriteria(gap: GapScore, direction: 'best' | 'worst', count = 3): CriterionGap[] {
  return [...gap.breakdown]
    .sort((a, b) => (direction === 'best' ? b.weighted - a.weighted : a.weighted - b.weighted))
    .slice(0, count);
}

function criteriaLines(criteria: CriterionGap[]): string {
  if (criteria.length === 0) return '—';
  return criteria
    .map((c) => `• ${CRITERION_LABELS[c.criterion] ?? c.criterion} : ${formatPct(c.normalized)}`)
    .join('\n');
}

function pairLine(gap: GapScore): string {
  return `**${gap.player.name}** (${gap.player.championName}) vs **${gap.opponent.name}** (${gap.opponent.championName})`;
}

export function buildMvpEmbed(result: MatchResult): EmbedBuilder {
  const { mvp } = result;
  return new EmbedBuilder()
    .setColor(GREEN)
    .setTitle(`🏆 MVP — ${mvp.player.name} (${ROLE_LABELS[mvp.role]})`)
    .setDescription(`${pairLine(mvp)}\nGap total : **${formatPct(mvp.totalGap)}**`)
    .addFields({ name: 'Points dominants', value: criteriaLines(topCriteria(mvp, 'best')) });
}

export function buildGapAwardEmbed(result: MatchResult): EmbedBuilder {
  const { gapAward } = result;
  return new EmbedBuilder()
    .setColor(RED)
    .setTitle(`💀 Gap Award — ${gapAward.player.name} (${ROLE_LABELS[gapAward.role]})`)
    .setDescription(`${pairLine(gapAward)}\nGap total : **${formatPct(gapAward.totalGap)}**`)
    .addFields({ name: 'Points faibles', value: criteriaLines(topCriteria(gapAward, 'worst')) });
}

export function buildRecapEmbed(result: MatchResult): EmbedBuilder {
  const sorted = [...result.allGaps].sort((a, b) => b.totalGap - a.totalGap);
  const lines = sorted.map((g, i) => {
    const icon = i === 0 ? '🏆' : i === sorted.length - 1 ? '💀' : '▫️';
    return `${icon} **${ROLE_LABELS[g.role]}** ${g.player.name} : ${formatPct(g.totalGap)} (vs ${g.opponent.name})`;
  });
  const minutes = Math.round(result.gameDurationSec / 60);
  return new EmbedBuilder()
    .setColor(result.win ? GREEN : RED)
    .setTitle(`${result.win ? 'Victoire ✅' : 'Défaite ❌'} — 5-stack analysée`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `Match ${result.matchId} • ${minutes} min` });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/discord/embeds.test.ts`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: french discord embeds (MVP, Gap Award, recap)"
```

---

### Task 14: Bot wiring, output channel, and entrypoint

> **Note post-revue (Task 12, 2026-06-11) :** `riotId` (issu de l'API Riot, donc contrôlable par le nom de compte) est interpolé dans les réponses des commandes. Le code de `dispatch` ci-dessous fait `interaction.editReply(content)` avec une string nue, ce qui laisse Discord résoudre `@everyone`/`@here`/mentions de rôles. **L'implémentation doit utiliser `interaction.editReply({ content, allowedMentions: { parse: [] } })`** — les mentions `<@id>` restent affichées/cliquables mais ne notifient plus. Risque faible (serveur privé entre amis) mais le correctif est gratuit.

> **Note post-revue opus (Task 14, 2026-06-11) — trois écarts au code ci-dessous, appliqués après coup :**
> 1. **Fenêtre pré-`/setchannel`** : `postResult` retourne sans envoyer quand aucun salon n'est configuré, et le poller marquait alors le match `completed` — un 5-stack joué avant `/setchannel` était consommé sans jamais être posté. Fix : `PollerOptions.isOutputConfigured()` ; `pollOnce` tient les candidats (watermarks gelés, mécanique Task 11) tant que le salon n'existe pas, puis poste dès configuration. Lancer `postResult` en erreur aurait été pire (re-fetch match + 10 league lookups à chaque cycle, indéfiniment).
> 2. **READY vs `login()`** : `login()` se résout avant l'événement READY ; le cron est désormais armé après `ClientReady` (`if (!client.isReady()) await once(client, Events.ClientReady)`).
> 3. **Shutdown** : `pool.end()` peut pendre indéfiniment (connexion DB figée) ; `Promise.race` avec un timeout de grâce de 5 s avant `process.exit(0)`.

**Files:**
- Create: `src/discord/bot.ts`
- Create: `src/discord/output.ts`
- Modify: `src/index.ts` (replace the placeholder)

Thin glue around tested modules — verified by `npm run typecheck` + full test suite (no new unit tests; discord.js client behavior is validated live in Phase 5's smoke test).

- [ ] **Step 1: Write `src/discord/bot.ts`**

```ts
import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  handlePlayers,
  handleRegister,
  handleSetChannel,
  handleUnregister,
  type CommandDeps,
} from './commands.js';

export function buildCommands() {
  return [
    new SlashCommandBuilder()
      .setName('register')
      .setDescription("S'enregistrer dans le pool de tracking avec son Riot ID")
      .addStringOption((option) =>
        option.setName('riot_id').setDescription('Ton Riot ID au format Pseudo#TAG (ex: Faker#KR1)').setRequired(true),
      ),
    new SlashCommandBuilder().setName('unregister').setDescription('Se retirer du pool de tracking'),
    new SlashCommandBuilder().setName('players').setDescription('Lister les joueurs du pool'),
    new SlashCommandBuilder()
      .setName('setchannel')
      .setDescription('Poster les résultats des 5-stacks dans ce salon')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  ].map((command) => command.toJSON());
}

async function dispatch(deps: CommandDeps, interaction: ChatInputCommandInteraction): Promise<string> {
  switch (interaction.commandName) {
    case 'register':
      return handleRegister(deps, interaction.user.id, interaction.options.getString('riot_id', true));
    case 'unregister':
      return handleUnregister(deps, interaction.user.id);
    case 'players':
      return handlePlayers(deps);
    case 'setchannel':
      return handleSetChannel(deps, interaction.channelId);
    default:
      return `Commande inconnue : ${interaction.commandName}`;
  }
}

export function createBot(options: { token: string; guildId: string | null }, deps: CommandDeps): Client {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  client.once(Events.ClientReady, (readyClient) => {
    void (async () => {
      const rest = new REST().setToken(options.token);
      const body = buildCommands();
      const appId = readyClient.application.id;
      if (options.guildId) {
        await rest.put(Routes.applicationGuildCommands(appId, options.guildId), { body });
      } else {
        await rest.put(Routes.applicationCommands(appId), { body });
      }
      console.info(`Discord bot connected as ${readyClient.user.tag}`);
    })().catch((error) => console.error('slash command registration failed', error));
  });

  client.on(Events.InteractionCreate, (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    void (async () => {
      // /register calls the throttled Riot queue and can exceed Discord's 3 s
      // initial-reply window — always defer.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const content = await dispatch(deps, interaction);
      await interaction.editReply(content);
    })().catch(async (error) => {
      console.error(`command /${interaction.commandName} failed`, error);
      const content = '❌ Une erreur est survenue. Réessaie plus tard.';
      try {
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply(content);
        } else {
          await interaction.reply({ content, flags: MessageFlags.Ephemeral });
        }
      } catch {
        // interaction expired — nothing else to do
      }
    });
  });

  return client;
}
```

- [ ] **Step 2: Write `src/discord/output.ts`**

```ts
import type { Client } from 'discord.js';
import { OUTPUT_CHANNEL_KEY } from '../config/constants.js';
import type { MatchResult } from '../types/domain.js';
import { buildGapAwardEmbed, buildMvpEmbed, buildRecapEmbed } from './embeds.js';

export interface OutputStore {
  getConfigValue(key: string): Promise<string | null>;
}

/** Posts the recap + MVP + Gap Award embeds to the configured channel.
 * Logs and returns quietly when no channel is configured yet. */
export async function postResult(client: Client, store: OutputStore, result: MatchResult): Promise<void> {
  const channelId = await store.getConfigValue(OUTPUT_CHANNEL_KEY);
  if (!channelId) {
    console.warn(`match ${result.matchId} scored but no output channel configured (/setchannel)`);
    return;
  }
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isSendable()) {
    console.warn(`output channel ${channelId} is missing or not sendable`);
    return;
  }
  await channel.send({
    embeds: [buildRecapEmbed(result), buildMvpEmbed(result), buildGapAwardEmbed(result)],
  });
}
```

- [ ] **Step 3: Replace `src/index.ts`**

```ts
import 'dotenv/config';
import { MATCH_IDS_COUNT, MIN_GAME_DURATION_SEC, TRACKED_QUEUE_IDS } from './config/constants.js';
import { loadConfig } from './config/env.js';
import { loadWeights } from './config/weights.js';
import { applySchema, createPool } from './db/client.js';
import * as botConfig from './db/config.js';
import * as matches from './db/matches.js';
import * as players from './db/players.js';
import * as pollState from './db/pollState.js';
import { createBot } from './discord/bot.js';
import { postResult } from './discord/output.js';
import { Poller } from './polling/poller.js';
import { startPolling } from './polling/scheduler.js';
import { RiotClient } from './riot/client.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const weights = loadWeights(config.weightsPath);

  const pool = createPool(config.databaseUrl);
  await applySchema(pool);

  const riot = new RiotClient({
    apiKey: config.riotApiKey,
    regional: config.riotRegional,
    platform: config.riotPlatform,
    minIntervalMs: config.riotRequestIntervalMs,
  });

  const client = createBot(
    { token: config.discordToken, guildId: config.discordGuildId },
    {
      riot,
      store: {
        upsertPlayer: (player) => players.upsertPlayer(pool, player),
        removePlayer: (discordId) => players.removePlayer(pool, discordId),
        listPlayers: () => players.listPlayers(pool),
        setConfigValue: (key, value) => botConfig.setConfigValue(pool, key, value),
      },
    },
  );

  const poller = new Poller({
    riot,
    store: {
      listPlayers: () => players.listPlayers(pool),
      getLastMatchId: (puuid) => pollState.getLastMatchId(pool, puuid),
      upsertPollState: (puuid, lastMatchId) => pollState.upsertPollState(pool, puuid, lastMatchId),
      isMatchProcessed: (matchId) => matches.isMatchProcessed(pool, matchId),
      markMatchProcessed: (matchId, status, result) => matches.markMatchProcessed(pool, matchId, status, result),
    },
    weights,
    trackedQueueIds: TRACKED_QUEUE_IDS,
    minGameDurationSec: MIN_GAME_DURATION_SEC,
    matchIdsCount: MATCH_IDS_COUNT,
    onResult: (result) => postResult(client, { getConfigValue: (key) => botConfig.getConfigValue(pool, key) }, result),
  });

  await client.login(config.discordToken);
  const scheduler = startPolling(poller, config.pollIntervalMinutes);
  console.info(`LoL Tracker Bot started — polling every ${config.pollIntervalMinutes} min`);

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`${signal} received, shutting down`);
    scheduler.stop();
    void Promise.allSettled([client.destroy(), pool.end()]).then(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('fatal startup error', error);
  process.exit(1);
});
```

- [ ] **Step 4: Typecheck + full test suite + lint + build**

Run: `npm run typecheck`
Expected: exits 0.

Run: `npm test`
Expected: ALL tests pass (≈ 80 tests across 11 files).

Run: `npm run lint`
Expected: exits 0 (fix any findings — unused vars, floating promises — before committing).

Run: `npm run build`
Expected: exits 0, `dist/index.js` exists.

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: discord bot wiring, result output, and app entrypoint"
```

---

### Task 15: Deployment artifacts + docs

**Files:**
- Create: `ecosystem.config.cjs`, `docker-compose.dev.yml`, `docs/DEPLOY.md`
- Modify: `README.md`

- [ ] **Step 1: Write `ecosystem.config.cjs`** (PM2 — CommonJS on purpose, PM2 requires it):

```js
module.exports = {
  apps: [
    {
      name: 'lol-tracker-bot',
      script: 'dist/index.js',
      cwd: __dirname, // weights.json and .env resolve relative to the repo root
      max_restarts: 10,
      restart_delay: 5000,
      env: { NODE_ENV: 'production' },
    },
  ],
};
```

- [ ] **Step 2: Write `docker-compose.dev.yml`** (local dev database only — production uses the VM's native PostgreSQL):

```yaml
services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: loltracker
      POSTGRES_PASSWORD: loltracker
      POSTGRES_DB: loltracker
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

volumes:
  pgdata:
```

- [ ] **Step 3: Write `docs/DEPLOY.md`**

````markdown
# Déploiement — Oracle Cloud Free Tier

Cible : instance ARM Ampere A1 (Always Free), Ubuntu 22.04+, Node.js 22, PostgreSQL et PM2 sur la même VM.

## 1. Créer la VM

1. Console Oracle Cloud → Compute → Instances → Create instance.
2. Image : Ubuntu 22.04 (aarch64). Shape : VM.Standard.A1.Flex (ex. 2 OCPU / 12 GB — Always Free).
3. Ajouter ta clé SSH, créer, noter l'IP publique.
4. Aucun port entrant à ouvrir : le bot fait uniquement des connexions sortantes (Discord + Riot).

## 2. Installer Node.js 22 + PostgreSQL

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs postgresql postgresql-contrib git
node -v   # v22.x
```

## 3. Créer la base

```bash
sudo -u postgres psql <<'SQL'
CREATE USER loltracker WITH PASSWORD 'CHANGE_ME';
CREATE DATABASE loltracker OWNER loltracker;
SQL
```

## 4. Déployer le bot

```bash
git clone <repo-url> ~/lol-tracker-bot
cd ~/lol-tracker-bot
npm ci
npm run build
cp .env.example .env
nano .env   # DISCORD_TOKEN, RIOT_API_KEY, DATABASE_URL=postgres://loltracker:CHANGE_ME@localhost:5432/loltracker
```

Le schéma SQL est appliqué automatiquement au démarrage (idempotent).

## 5. PM2

```bash
sudo npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup   # exécuter la commande affichée pour l'autostart au boot
pm2 logs lol-tracker-bot
```

## 6. Validation live (Phase 5 du plan)

1. `pm2 logs` : `Discord bot connected as ...` puis `LoL Tracker Bot started`.
2. Sur Discord : `/setchannel` dans le salon des résultats, `/register Pseudo#TAG` pour 5 joueurs, `/players` pour vérifier.
3. Jouer une partie en 5-stack (flex/normal/clash) : le recap + MVP + Gap Award doivent apparaître < 5 min après la fin.
4. `sudo reboot` : le bot doit revenir tout seul (PM2 startup) et reprendre le polling depuis l'état en base.

## Maintenance

- Ajuster les poids : éditer `config/weights.json` puis `pm2 restart lol-tracker-bot` (pas de rebuild).
- Mettre à jour : `git pull && npm ci && npm run build && pm2 restart lol-tracker-bot`.
- Logs : `pm2 logs`, monitoring : `pm2 monit`, espace disque : `df -h`.
````

- [ ] **Step 4: Rewrite `README.md`**

````markdown
# LoL Tracker Bot

Bot Discord qui track les parties **5-stack** d'un groupe d'amis sur League of Legends, calcule le **gap** de chaque joueur contre son vis-à-vis de lane (9 critères pondérés par rôle), puis poste le **MVP** 🏆 et le **Gap Award** 💀 dans un salon Discord.

## Fonctionnement

1. Les joueurs s'enregistrent avec `/register Pseudo#TAG`.
2. Toutes les 2 minutes, le bot interroge l'API Riot (match-v5) pour détecter les nouvelles parties.
3. Quand une partie contient **exactement 5 joueurs enregistrés dans la même équipe** (flex, normal, clash), il la score :
   - chaque joueur est comparé à l'adversaire du même rôle (`teamPosition`) ;
   - 9 critères : CS, or, XP, tourelles/plates, première tourelle, kill participation, part des dégâts, score de vision, elo solo queue (modulateur) ;
   - normalisation relative `(joueur − adversaire) / max(joueur, adversaire)` puis somme pondérée par rôle (`config/weights.json`).
4. Résultats postés dans le salon configuré via `/setchannel` : recap d'équipe + MVP + Gap Award.

## Commandes Discord

| Commande | Effet |
|---|---|
| `/register riot_id:<Pseudo#TAG>` | Rejoindre le pool de tracking |
| `/unregister` | Quitter le pool |
| `/players` | Lister les joueurs du pool |
| `/setchannel` | Choisir le salon des résultats (admin) |

## Développement local

Prérequis : Node.js ≥ 20, Docker (ou un PostgreSQL local).

```powershell
npm install
docker compose -f docker-compose.dev.yml up -d   # PostgreSQL local
Copy-Item .env.example .env                      # puis remplir les tokens
npm run dev
```

Vérifier la clé Riot : `npx tsx scripts/smoke-riot.ts "TonPseudo#TAG"`

Tests et qualité :

```powershell
npm test            # vitest
npm run typecheck   # tsc strict
npm run lint        # eslint
npm run build       # compile vers dist/
```

## Configuration

Variables d'environnement : voir `.env.example`. Les poids du scoring sont dans `config/weights.json` (la somme des poids par rôle doit faire 1.0) — modifiables sans recompiler, un restart suffit.

## Déploiement

Guide complet Oracle Cloud Free Tier + PM2 : [docs/DEPLOY.md](docs/DEPLOY.md).

## Clés d'API

- **Discord** : https://discord.com/developers/applications (activer le bot, l'inviter avec les scopes `bot` + `applications.commands`)
- **Riot Games** : https://developer.riotgames.com

## Architecture

Conception détaillée : `_bmad-output/problem-solution-2026-03-12.md` (architecture + plan de phases) et `_bmad-output/brainstorming/brainstorm-gap-criteria.md` (critères par rôle, tiers 1/2/3).

Pipeline de scoring (fonctions pures, extensible aux critères Tier 1.5/2/3 sans refactor) :

```
RiotMatch → extractPairs → scorePair (poids JSON) → rankGaps → MatchResult → embeds Discord
```
````

- [ ] **Step 5: Final verification**

Run: `npm test`
Expected: all tests pass.

Run: `npm run typecheck; npm run lint; npm run build`
Expected: all exit 0.

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "docs: deployment guide, PM2 config, dev compose, README"
```

---

## Revue finale de branche (2026-06-11) — correctifs post-Task 15

Quatre findings de la revue finale (modèle le plus capable), corrigés avant merge :
1. **FK 23503 au changement de compte** : `upsertPlayer` purge désormais le poll state de l'ancien puuid avant l'upsert (baseline frais — porter l'ancien watermark aurait scoré l'historique pré-enregistrement du nouveau compte).
2. **`postResult` vs salon supprimé** : `channels.fetch` **rejette** (10003/50001), il ne résout jamais `null` — la branche « warn + consume » documentée était inatteignable et produisait la boucle empoisonnée. Les deux codes sont maintenant routés vers la consommation ; les erreurs transport continuent de remonter (retry). `tests/discord/output.test.ts` couvre le contrat (le module n'avait aucun test).
3. **Commandes guild-only** (`setContexts(InteractionContextType.Guild)`) : en DM, la garde ManageGuild ne s'applique pas — `/setchannel` pouvait rediriger silencieusement les résultats vers des DMs.
4. **Course d'enregistrement mi-cycle** : l'appartenance au pool est relue par candidat dans `processCandidate` (un skip est terminal) au lieu d'un snapshot en début de cycle.

Notes acceptées en l'état : ordre anti-chronologique du rattrapage multi-candidats, pas de garde NaN sur dérive du contrat Riot (types-as-trust assumé), smoke script exigeant le `.env` complet, appartenance évaluée au moment du scoring.

## Out of scope (MVP) — documented for the record

- **Tier 1.5+ criteria** (timeline-based: solo kills, deaths with summs up, first death in teamfight, objectives) — plug into `src/scoring/metrics.ts` + `config/weights.json` later.
- **Blame Graph, Gap History, Discord punishments (mute)** — Tier 2/3 features; `processed_matches.result_json` already stores every scored result so Gap History has data from day one.
- **Actual Oracle Cloud provisioning** — manual steps documented in `docs/DEPLOY.md`; requires the user's cloud account, Discord token, and Riot production key.

## Verification against the spec (Phase mapping)

| Spec phase | Covered by |
|---|---|
| Phase 0 (bootstrap, schema, riot client, env) | Tasks 1, 2, 3, 9, 10 (+ smoke script) |
| Phase 1 (bot + register/unregister/players) | Tasks 12, 14 |
| Phase 2 (polling + 5-stack detection + dedup) | Tasks 10, 11 |
| Phase 3 (scoring pipeline, 9 criteria, weights.json) | Tasks 4, 5, 6, 7, 8 |
| Phase 4 (embeds MVP/Gap/recap + /setchannel) | Tasks 12, 13, 14 |
| Phase 5 (deployment) | Task 15 (artifacts + guide; live test is manual) |

