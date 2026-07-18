import pg from 'pg';
import { SCHEMA_SQL } from './schema.js';

export type DbPool = pg.Pool;

export function createPool(databaseUrl: string): DbPool {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  // pg emits 'error' for idle clients (network blip, postgres restart); with
  // no listener that event crashes the process. In-flight queries still
  // reject on their own, so logging is all that is needed here.
  pool.on('error', (error) => console.error('pg pool idle client error', error));
  return pool;
}

export async function applySchema(pool: DbPool): Promise<void> {
  await pool.query(SCHEMA_SQL);
}
