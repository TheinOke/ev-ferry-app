import type { Pool } from 'pg';

export function createHealthRepository(database: Pool) {
  return async function checkDatabaseConnection(): Promise<void> {
    await database.query('SELECT 1');
  };
}
