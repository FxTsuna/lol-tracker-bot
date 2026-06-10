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
