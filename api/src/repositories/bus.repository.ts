import type { Pool, PoolClient } from 'pg';
import type { Bus, BusListResponse, CreateBusRequest, ListBusesQuery, UpdateBusRequest } from '../models/bus.js';
import { createActorTransaction } from './actor-transaction.js';

interface BusRow {
  id: string;
  fleet_number: string;
  seat_capacity: number;
  capacity_locked: boolean;
  registration_number: string | null;
  model: string | null;
  available: boolean;
  retired_at: Date | null;
}

type ResolvedBusQuery = Required<Omit<ListBusesQuery, 'available'>> & Pick<ListBusesQuery, 'available'>;
const columns = 'id, fleet_number, seat_capacity, ev_ferry.bus_capacity_locked(id) AS capacity_locked, registration_number, model, available, retired_at';
const fieldColumns = { fleetNumber: 'fleet_number', seatCapacity: 'seat_capacity', registrationNumber: 'registration_number',
  model: 'model', available: 'available' };

function toBus(row: BusRow): Bus {
  return { id: row.id, fleetNumber: row.fleet_number, seatCapacity: row.seat_capacity, capacityLocked: row.capacity_locked,
    registrationNumber: row.registration_number, model: row.model, available: row.available,
    status: row.retired_at ? 'retired' : 'active', retiredAt: row.retired_at?.toISOString() ?? null };
}

async function findBus(client: PoolClient, id: string): Promise<Bus | null> {
  const { rows } = await client.query<BusRow>(`SELECT ${columns} FROM ev_ferry.buses WHERE id = $1`, [id]);
  return rows[0] ? toBus(rows[0]) : null;
}

export function createBusRepository(database: Pool) {
  const withActor = createActorTransaction(database);
  return {
    list(actorId: string, query: ResolvedBusQuery): Promise<BusListResponse> {
      return withActor(actorId, async client => {
        const { search, status, page, pageSize, available } = query;
        const where = `WHERE ($1 = 'all' OR ($1 = 'active' AND retired_at IS NULL)
          OR ($1 = 'retired' AND retired_at IS NOT NULL)) AND
          (strpos(lower(fleet_number), lower($2)) > 0 OR strpos(lower(coalesce(registration_number, '')), lower($2)) > 0
            OR strpos(lower(coalesce(model, '')), lower($2)) > 0)
          AND ($3::boolean IS NULL OR available = $3)`;
        const filters = [status, search, available ?? null];
        const { rows: count } = await client.query<{ total: string }>(`SELECT count(*) AS total FROM ev_ferry.buses ${where}`, filters);
        const { rows } = await client.query<BusRow>(`SELECT ${columns} FROM ev_ferry.buses ${where}
          ORDER BY lower(fleet_number), fleet_number, id LIMIT $4 OFFSET $5`, [...filters, pageSize, (page - 1) * pageSize]);
        return { items: rows.map(toBus), page, pageSize, total: Number(count[0].total) };
      }, true);
    },
    get(actorId: string, id: string) { return withActor(actorId, client => findBus(client, id), true); },
    create(actorId: string, input: CreateBusRequest) {
      return withActor(actorId, async client => {
        const { rows } = await client.query<BusRow>(`INSERT INTO ev_ferry.buses (fleet_number, seat_capacity, registration_number, model, available)
          VALUES ($1, $2, $3, $4, $5) RETURNING ${columns}`,
        [input.fleetNumber, input.seatCapacity, input.registrationNumber ?? null, input.model ?? null, input.available ?? true]);
        return toBus(rows[0]);
      });
    },
    update(actorId: string, id: string, input: UpdateBusRequest): Promise<Bus | 'retired' | null> {
      return withActor(actorId, async client => {
        const fields = (Object.keys(fieldColumns) as Array<keyof UpdateBusRequest>).filter(key => input[key] !== undefined);
        const assignments = fields.map((key, index) => `${fieldColumns[key]} = $${index + 2}`).join(', ');
        const { rows } = await client.query<BusRow>(`UPDATE ev_ferry.buses SET ${assignments}
          WHERE id = $1 AND retired_at IS NULL RETURNING ${columns}`, [id, ...fields.map(key => input[key])]);
        if (rows[0]) return toBus(rows[0]);
        const existing = await findBus(client, id);
        return existing?.status === 'retired' ? 'retired' : null;
      });
    },
    retire(actorId: string, id: string): Promise<boolean> {
      return withActor(actorId, async client => {
        const { rows } = await client.query<{ retired: boolean }>("SELECT ev_ferry.retire_service_record('buses', $1) AS retired", [id]);
        if (rows[0].retired) return true;
        return (await findBus(client, id))?.status === 'retired';
      });
    },
  };
}
