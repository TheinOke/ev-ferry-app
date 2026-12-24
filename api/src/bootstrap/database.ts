import { Pool } from 'pg';

let pool: Pool | undefined;

export function initializeDatabase(): Pool {
  if (!pool) {
    pool = new Pool({ connectionTimeoutMillis: 2_000 });
    pool.on('error', (error) => console.error('PostgreSQL idle connection error', error));
  }

  return pool;
}
