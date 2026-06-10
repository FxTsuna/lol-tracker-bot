import pg from 'pg';
import { SCHEMA_SQL } from './schema.js';

export type DbPool = pg.Pool;

export function createPool(databaseUrl: string): DbPool {
  return new pg.Pool({ connectionString: databaseUrl });
}

export async function applySchema(pool: DbPool): Promise<void> {
  await pool.query(SCHEMA_SQL);
}
