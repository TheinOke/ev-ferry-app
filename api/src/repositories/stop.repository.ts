import type { Pool, PoolClient } from 'pg';
import type { CreateStopRequest, ListStopsQuery, Stop, StopListResponse, UpdateStopRequest } from '../models/stop.js';
import { createActorTransaction } from './actor-transaction.js';

interface StopRow {
  id: string;
  name: string;
  latitude: string;
  longitude: string;
  location_locked: boolean;
  address: string | null;
  landmark: string | null;
  retired_at: Date | null;
}

const columns = 'id, name, latitude, longitude, location_locked, address, landmark, retired_at';

function toStop(row: StopRow): Stop {
  return { id: row.id, name: row.name, latitude: Number(row.latitude), longitude: Number(row.longitude),
    locationLocked: row.location_locked, address: row.address, landmark: row.landmark,
    status: row.retired_at ? 'retired' : 'active', retiredAt: row.retired_at?.toISOString() ?? null };
}

async function findStop(client: PoolClient, id: string): Promise<Stop | null> {
  const { rows } = await client.query<StopRow>(`SELECT ${columns} FROM ev_ferry.stops WHERE id = $1`, [id]);
  return rows[0] ? toStop(rows[0]) : null;
}

export function createStopRepository(database: Pool) {
  const withActor = createActorTransaction(database);
  return {
    list(actorId: string, query: Required<ListStopsQuery>): Promise<StopListResponse> {
      return withActor(actorId, async client => {
        const { search, status, page, pageSize } = query;
        const where = `WHERE ($1 = 'all' OR ($1 = 'active' AND retired_at IS NULL)
          OR ($1 = 'retired' AND retired_at IS NOT NULL)) AND
          (strpos(lower(name), lower($2)) > 0 OR strpos(lower(coalesce(address, '')), lower($2)) > 0
            OR strpos(lower(coalesce(landmark, '')), lower($2)) > 0)`;
        const { rows: count } = await client.query<{ total: string }>(`SELECT count(*) AS total FROM ev_ferry.stops ${where}`, [status, search]);
        const { rows } = await client.query<StopRow>(`SELECT ${columns} FROM ev_ferry.stops ${where}
          ORDER BY lower(name), name, id LIMIT $3 OFFSET $4`, [status, search, pageSize, (page - 1) * pageSize]);
        return { items: rows.map(toStop), page, pageSize, total: Number(count[0].total) };
      }, true);
    },
    get(actorId: string, id: string) {
      return withActor(actorId, client => findStop(client, id), true);
    },
    create(actorId: string, input: CreateStopRequest) {
      return withActor(actorId, async client => {
        const { rows } = await client.query<StopRow>(`INSERT INTO ev_ferry.stops (name, latitude, longitude, address, landmark)
          VALUES ($1, $2, $3, $4, $5) RETURNING ${columns}`,
          [input.name, input.latitude, input.longitude, input.address ?? null, input.landmark ?? null]);
        return toStop(rows[0]);
      });
    },
    update(actorId: string, id: string, input: UpdateStopRequest): Promise<Stop | 'retired' | null> {
      return withActor(actorId, async client => {
        const fields = (['name', 'latitude', 'longitude', 'address', 'landmark'] as const).filter(key => input[key] !== undefined);
        const assignments = fields.map((key, index) => `${key} = $${index + 2}`).join(', ');
        const { rows } = await client.query<StopRow>(`UPDATE ev_ferry.stops SET ${assignments}
          WHERE id = $1 AND retired_at IS NULL RETURNING ${columns}`, [id, ...fields.map(key => input[key])]);
        if (rows[0]) return toStop(rows[0]);
        const existing = await findStop(client, id);
        return existing?.status === 'retired' ? 'retired' : null;
      });
    },
    retire(actorId: string, id: string): Promise<boolean> {
      return withActor(actorId, async client => {
        const { rows } = await client.query<{ retired: boolean }>("SELECT ev_ferry.retire_service_record('stops', $1) AS retired", [id]);
        if (rows[0].retired) return true;
        return (await findStop(client, id))?.status === 'retired';
      });
    },
  };
}
