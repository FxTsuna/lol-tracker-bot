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
