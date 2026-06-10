import type { DbPool } from './client.js';

export interface PollState {
  exists: boolean;
  lastMatchId: string | null;
}

/** exists=false means this player was never polled (first-poll baseline case). */
export async function getLastMatchId(pool: DbPool, puuid: string): Promise<PollState> {
  const res = await pool.query('SELECT last_match_id FROM player_poll_state WHERE puuid = $1', [puuid]);
  if (res.rows.length === 0) return { exists: false, lastMatchId: null };
  return { exists: true, lastMatchId: res.rows[0].last_match_id as string | null };
}

export async function upsertPollState(pool: DbPool, puuid: string, lastMatchId: string | null): Promise<void> {
  await pool.query(
    `INSERT INTO player_poll_state (puuid, last_match_id, last_checked_at) VALUES ($1, $2, now())
     ON CONFLICT (puuid) DO UPDATE SET last_match_id = EXCLUDED.last_match_id, last_checked_at = now()`,
    [puuid, lastMatchId],
  );
}
