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
