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
