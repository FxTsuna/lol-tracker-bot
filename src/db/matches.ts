import type { DbPool } from './client.js';

export type MatchStatus = 'completed' | 'skipped';

export async function isMatchProcessed(pool: DbPool, matchId: string): Promise<boolean> {
  const res = await pool.query('SELECT 1 FROM processed_matches WHERE match_id = $1', [matchId]);
  return (res.rowCount ?? 0) > 0;
}

/** First write wins (DO NOTHING): the poller checks isMatchProcessed before
 * scoring, so a conflicting second call only happens on an idempotent retry. */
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
