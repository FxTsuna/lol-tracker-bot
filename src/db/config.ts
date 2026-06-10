import type { DbPool } from './client.js';

export async function getConfigValue(pool: DbPool, key: string): Promise<string | null> {
  const res = await pool.query('SELECT value FROM bot_config WHERE key = $1', [key]);
  if (res.rows.length === 0) return null;
  return res.rows[0].value as string;
}

export async function setConfigValue(pool: DbPool, key: string, value: string): Promise<void> {
  await pool.query(
    `INSERT INTO bot_config (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value],
  );
}
