import type { Pool, PoolClient } from 'pg';
import type { CompanyBillingSummary, CompanyDetails, CompanyListResponse, CompanyRetirementBlockers, ManagedCompany,
  CreateCompanyRequest, ListCompaniesQuery, UpdateCompanyRequest } from '../models/company.js';
import { createActorTransaction } from './actor-transaction.js';

interface CompanyRow {
  id: string; code: string; name: string; created_at: Date; retired_at: Date | null;
  active_hr_count: string; enrolled_rider_count: string; pending_registration_count: string;
}
const columns = `c.id,c.code,c.name,c.created_at,c.retired_at,
  CASE WHEN c.retired_at IS NULL THEN (SELECT count(*) FROM ev_ferry.company_hr_memberships h
    JOIN ev_ferry.accounts a ON a.id=h.account_id WHERE h.company_id=c.id AND h.revoked_at IS NULL
    AND a.retired_at IS NULL AND a.disabled_at IS NULL) ELSE 0 END AS active_hr_count,
  CASE WHEN c.retired_at IS NULL THEN (SELECT count(*) FROM ev_ferry.company_ferry_memberships m
    JOIN ev_ferry.riders r ON r.id=m.rider_id JOIN ev_ferry.accounts a ON a.id=r.account_id
    WHERE m.company_id=c.id AND m.cancelled_at IS NULL AND m.effective @> (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Yangon')::date
    AND r.retired_at IS NULL AND a.retired_at IS NULL AND a.disabled_at IS NULL) ELSE 0 END AS enrolled_rider_count,
  CASE WHEN c.retired_at IS NULL THEN (SELECT count(*) FROM ev_ferry.company_ferry_memberships m
    WHERE m.company_id=c.id AND m.cancelled_at IS NULL AND m.rider_id IS NULL
    AND m.effective @> (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Yangon')::date) ELSE 0 END AS pending_registration_count`;
function toCompany(row: CompanyRow): ManagedCompany {
  return { id: row.id, code: row.code, name: row.name, status: row.retired_at ? 'retired' : 'active',
    createdAt: row.created_at.toISOString(), retiredAt: row.retired_at?.toISOString() ?? null,
    activeHrCount: Number(row.active_hr_count), enrolledRiderCount: Number(row.enrolled_rider_count),
    pendingRegistrationCount: Number(row.pending_registration_count) };
}
async function findCompany(client: PoolClient, id: string) {
  const { rows } = await client.query<CompanyRow>(`SELECT ${columns} FROM ev_ferry.companies c WHERE c.id=$1`, [id]);
  return rows[0] ? toCompany(rows[0]) : null;
}
async function details(client: PoolClient, id: string): Promise<CompanyDetails | null> {
  const company = await findCompany(client,id);
  if (!company) return null;
  const { rows: agreements } = await client.query<CompanyBillingSummary>(`SELECT id AS "agreementId",
    monthly_fee::text AS "monthlyFeeMmk",lower(effective)::text AS "effectiveFrom",upper(effective)::text AS "effectiveUntil"
    FROM ev_ferry.company_billing_agreements WHERE company_id=$1
      AND effective @> (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Yangon')::date`, [id]);
  const { rows } = await client.query<{ blockers: CompanyRetirementBlockers }>(
    'SELECT ev_ferry.company_retirement_blockers($1) AS blockers',[id]);
  return { ...company, currentBillingAgreement: agreements[0] ?? null, retirementBlockers: rows[0].blockers };
}
export function createCompanyRepository(database: Pool) {
  const withActor = createActorTransaction(database);
  return {
    list(actor: string, query: Required<ListCompaniesQuery>): Promise<CompanyListResponse> {
      return withActor(actor, async client => {
        const where = `WHERE ($1='all' OR ($1='active' AND c.retired_at IS NULL)
          OR ($1='retired' AND c.retired_at IS NOT NULL))
          AND (strpos(lower(c.code),lower($2))>0 OR strpos(lower(c.name),lower($2))>0)`;
        const filters = [query.status, query.search];
        const { rows: totals } = await client.query<{ total: string }>(
          `SELECT count(*) AS total FROM ev_ferry.companies c ${where}`, filters);
        const { rows } = await client.query<CompanyRow>(
          `SELECT ${columns} FROM (SELECT * FROM ev_ferry.companies c ${where}
            ORDER BY lower(c.name),lower(c.code),c.id LIMIT $3 OFFSET $4) c ORDER BY lower(c.name),lower(c.code),c.id`,
          [...filters, query.pageSize, (query.page-1)*query.pageSize]);
        return { items: rows.map(toCompany), page: query.page, pageSize: query.pageSize, total: Number(totals[0].total) };
      }, true);
    },
    get(actor: string, id: string) { return withActor(actor, client => details(client,id), true); },
    create(actor: string, input: CreateCompanyRequest) {
      return withActor(actor, async client => {
        const { rows } = await client.query<{ id: string }>('SELECT ev_ferry.create_company($1,$2) AS id',[input.code,input.name]);
        return findCompany(client,rows[0].id);
      });
    },
    update(actor: string, id: string, input: UpdateCompanyRequest) {
      return withActor(actor, async client => {
        const { rows } = await client.query<{ changed: boolean }>('SELECT ev_ferry.update_company($1,$2,$3) AS changed',
          [id,input.code??null,input.name??null]);
        const company = await findCompany(client,id);
        return rows[0].changed ? company : company?.status==='retired' ? 'retired' as const : null;
      });
    },
    retire(actor: string, id: string) {
      return withActor(actor, async client => {
        const { rows } = await client.query<{ retired: boolean }>("SELECT ev_ferry.retire_service_record('companies',$1) AS retired",[id]);
        return rows[0].retired || (await findCompany(client,id))?.status === 'retired';
      });
    },
  };
}
