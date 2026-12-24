import type { Pool, PoolClient } from 'pg';

export function createActorTransaction(database: Pool) {
  return async function withActor<T>(actorId: string, operation: (client: PoolClient) => Promise<T>, readOnly = false) {
    const client = await database.connect();
    try {
      await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
      await client.query("SELECT set_config('ev_ferry.account_id', $1, true)", [actorId]);
      const result = await operation(client);
      await client.query('COMMIT');
      client.release();
      return result;
    } catch (error) {
      client.release(true);
      throw error;
    }
  };
}
