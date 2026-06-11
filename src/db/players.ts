import type { RegisteredPlayer } from '../types/domain.js';
import type { DbPool } from './client.js';

export async function upsertPlayer(pool: DbPool, player: RegisteredPlayer): Promise<void> {
  // Account swap (/register with a different riot account): drop the old
  // puuid's poll state BEFORE the puuid update — the FK on player_poll_state
  // would otherwise reject the update (23503) — and so the new account gets
  // a fresh first-poll baseline. Carrying the old watermark over would make
  // the new account's whole id page look new and score its pre-registration
  // history. Same-account re-register matches puuid and deletes nothing.
  await pool.query(
    `DELETE FROM player_poll_state WHERE puuid IN (
       SELECT puuid FROM players WHERE discord_id = $1 AND puuid <> $2)`,
    [player.discordId, player.puuid],
  );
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
