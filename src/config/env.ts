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

  // 0 is allowed on purpose: it disables client-side throttling (e.g. high-limit keys).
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
