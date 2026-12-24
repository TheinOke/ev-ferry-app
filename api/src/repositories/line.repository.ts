import type { Pool, PoolClient } from 'pg';
import type { CreateLineRequest, Line, LineListResponse, ListLinesQuery, UpdateLineRequest } from '../models/line.js';
import { createActorTransaction } from './actor-transaction.js';

interface LineRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  retired_at: Date | null;
}

const columns = 'id, code, name, description, retired_at';

function toLine(row: LineRow): Line {
  return {
    id: row.id, code: row.code, name: row.name, description: row.description,
    status: row.retired_at ? 'retired' : 'active',
    retiredAt: row.retired_at?.toISOString() ?? null,
  };
}

async function findLine(client: PoolClient, id: string): Promise<Line | null> {
  const { rows } = await client.query<LineRow>(`SELECT ${columns} FROM ev_ferry.lines WHERE id = $1`, [id]);
  return rows[0] ? toLine(rows[0]) : null;
}

export function createLineRepository(database: Pool) {
  const withActor = createActorTransaction(database);

  return {
    list(actorId: string, query: Required<ListLinesQuery>): Promise<LineListResponse> {
      return withActor(actorId, async client => {
        const { page, pageSize, status, search } = query;
        const where = `WHERE ($1 = 'all' OR ($1 = 'active' AND retired_at IS NULL)
          OR ($1 = 'retired' AND retired_at IS NOT NULL))
          AND (strpos(lower(code), lower($2)) > 0 OR strpos(lower(name), lower($2)) > 0)`;
        const { rows: count } = await client.query<{ total: string }>(`SELECT count(*) AS total FROM ev_ferry.lines ${where}`, [status, search]);
        const { rows } = await client.query<LineRow>(`SELECT ${columns} FROM ev_ferry.lines ${where}
          ORDER BY lower(code), code, id LIMIT $3 OFFSET $4`, [status, search, pageSize, (page - 1) * pageSize]);
        return { items: rows.map(toLine), page, pageSize, total: Number(count[0].total) };
      }, true);
    },
    get(actorId: string, id: string) {
      return withActor(actorId, client => findLine(client, id), true);
    },
    create(actorId: string, input: CreateLineRequest) {
      return withActor(actorId, async client => {
        const { rows } = await client.query<LineRow>(`INSERT INTO ev_ferry.lines (code, name, description)
          VALUES ($1, $2, $3) RETURNING ${columns}`, [input.code, input.name, input.description ?? null]);
        return toLine(rows[0]);
      });
    },
    update(actorId: string, id: string, input: UpdateLineRequest): Promise<Line | 'retired' | null> {
      return withActor(actorId, async client => {
        const fields = (['code', 'name', 'description'] as const).filter(key => input[key] !== undefined);
        const assignments = fields.map((key, index) => `${key} = $${index + 2}`).join(', ');
        const { rows } = await client.query<LineRow>(`UPDATE ev_ferry.lines SET ${assignments}
          WHERE id = $1 AND retired_at IS NULL RETURNING ${columns}`, [id, ...fields.map(key => input[key])]);
        if (rows[0]) return toLine(rows[0]);
        const existing = await findLine(client, id);
        return existing?.status === 'retired' ? 'retired' : null;
      });
    },
    retire(actorId: string, id: string): Promise<boolean> {
      return withActor(actorId, async client => {
        const { rows } = await client.query<{ retired: boolean }>(
          "SELECT ev_ferry.retire_service_record('lines', $1) AS retired", [id],
        );
        if (rows[0].retired) return true;
        return (await findLine(client, id))?.status === 'retired';
      });
    },
  };
}
