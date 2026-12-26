import type { Pool, PoolClient } from 'pg';
import type { Driver, DriverListResponse, CreateDriverRequest, ListDriversQuery, UpdateDriverRequest } from '../models/driver.js';
import { createActorTransaction } from './actor-transaction.js';

interface DriverRow {
  id: string;
  account_id: string;
  full_name: string;
  phone: string | null;
  license_number: string | null;
  available: boolean;
  retirement_locked: boolean;
  running_assignment_locked: boolean;
  phone_change_allowed: boolean;
  retired_at: Date | null;
}

type ResolvedDriverQuery = Required<Omit<ListDriversQuery, 'available'>> & Pick<ListDriversQuery, 'available'>;

function toDriver(row: DriverRow): Driver {
  return {
    id: row.id, accountId: row.account_id, fullName: row.full_name, phone: row.phone,
    licenseNumber: row.license_number,
    available: row.available, retirementLocked: row.retirement_locked,
    runningAssignmentLocked: row.running_assignment_locked, phoneChangeAllowed: row.phone_change_allowed,
    status: row.retired_at ? 'retired' : 'active', retiredAt: row.retired_at?.toISOString() ?? null,
  };
}

async function findDriver(client: PoolClient, id: string): Promise<Driver | null> {
  const { rows } = await client.query<DriverRow>('SELECT * FROM ev_ferry.driver_management_records() WHERE id = $1', [id]);
  return rows[0] ? toDriver(rows[0]) : null;
}

async function updatedDriver(client: PoolClient, id: string, changed: boolean): Promise<Driver | 'retired' | null> {
  const driver = await findDriver(client, id);
  if (changed) return driver;
  return driver?.status === 'retired' ? 'retired' : null;
}

export function createDriverRepository(database: Pool) {
  const withActor = createActorTransaction(database);
  return {
    list(actorId: string, query: ResolvedDriverQuery): Promise<DriverListResponse> {
      return withActor(actorId, async client => {
        const { search, status, page, pageSize, available } = query;
        const where = `WHERE ($1 = 'all' OR ($1 = 'active' AND retired_at IS NULL)
          OR ($1 = 'retired' AND retired_at IS NOT NULL)) AND
          (strpos(lower(full_name), lower($2)) > 0 OR strpos(coalesce(phone, ''), $2) > 0
            OR strpos(lower(coalesce(license_number, '')), lower($2)) > 0)
          AND ($3::boolean IS NULL OR available = $3)`;
        const filters = [status, search, available ?? null];
        const { rows: count } = await client.query<{ total: string }>(`SELECT count(*) AS total FROM ev_ferry.driver_management_records() ${where}`, filters);
        const { rows } = await client.query<DriverRow>(`SELECT * FROM ev_ferry.driver_management_records() ${where}
          ORDER BY lower(full_name), full_name, id LIMIT $4 OFFSET $5`, [...filters, pageSize, (page - 1) * pageSize]);
        return { items: rows.map(toDriver), page, pageSize, total: Number(count[0].total) };
      }, true);
    },
    get(actorId: string, id: string) { return withActor(actorId, client => findDriver(client, id), true); },
    create(actorId: string, input: CreateDriverRequest) {
      return withActor(actorId, async client => {
        const { rows } = await client.query<{ id: string }>(
          'SELECT ev_ferry.register_driver($1, $2, $3, $4, $5) AS id',
          [input.fullName, input.phone, input.licenseNumber ?? null, null, input.available ?? true],
        );
        const driver = await findDriver(client, rows[0].id);
        if (!driver) throw new Error('Registered driver could not be retrieved');
        return driver;
      });
    },
    update(actorId: string, id: string, input: UpdateDriverRequest) {
      return withActor(actorId, async client => {
        const { rows } = await client.query<{ changed: boolean }>('SELECT ev_ferry.update_driver($1, $2::jsonb) AS changed', [id, JSON.stringify(input)]);
        return updatedDriver(client, id, rows[0].changed);
      });
    },
    changePhone(actorId: string, id: string, phone: string) {
      return withActor(actorId, async client => {
        const { rows } = await client.query<{ changed: boolean }>('SELECT ev_ferry.change_driver_phone($1, $2) AS changed', [id, phone]);
        return updatedDriver(client, id, rows[0].changed);
      });
    },
    retire(actorId: string, id: string): Promise<boolean> {
      return withActor(actorId, async client => {
        const { rows } = await client.query<{ retired: boolean }>("SELECT ev_ferry.retire_service_record('drivers', $1) AS retired", [id]);
        return rows[0].retired || (await findDriver(client, id))?.status === 'retired';
      });
    },
  };
}
