import type { Pool } from 'pg';
import type { RiderChallenge, RiderChallengeInput, RiderDirectoryQuery, RiderIdentityPurpose, RiderProfile } from '../models/rider.js';
import { createActorTransaction } from './actor-transaction.js';

export function createRiderRepository(pool: Pool) {
  const withActor = createActorTransaction(pool);
  async function mutation<T>(actor: string, statement: string, params: unknown[]) {
    return withActor(actor, async client => (await client.query<{ result: T }>(statement, params)).rows[0].result);
  }
  return {
    list(actor: string, query: RiderDirectoryQuery) {
      return withActor(actor, async client => {
        const where = `WHERE ($1 = '' OR strpos(lower(profile->>'fullName'),lower($1))>0
          OR strpos(coalesce(profile->>'phone',''),$1)>0)
          AND ($2::text IS NULL OR profile->>'bookingAccess'=$2)
          AND ($3::boolean IS NULL OR (profile->>'phoneVerified')::boolean=$3)
          AND ($4::date IS NULL OR ((profile->>'registeredAt')::timestamptz AT TIME ZONE 'Asia/Yangon')::date >= $4)
          AND ($5::date IS NULL OR ((profile->>'registeredAt')::timestamptz AT TIME ZONE 'Asia/Yangon')::date <= $5)`;
        const filters = [query.search, query.bookingAccess ?? null, query.phoneVerified ?? null, query.registeredFrom ?? null, query.registeredTo ?? null];
        const { rows: count } = await client.query<{ total: string }>('SELECT count(*) AS total FROM ev_ferry.customer_service_rider_records() ' + where, filters);
        const { rows } = await client.query<{ profile: RiderProfile }>(`SELECT profile FROM ev_ferry.customer_service_rider_records() ${where}
          ORDER BY lower(profile->>'fullName'),id LIMIT $6 OFFSET $7`, [...filters, query.pageSize, (query.page - 1) * query.pageSize]);
        return { items: rows.map(row => row.profile), page: query.page, pageSize: query.pageSize, total: Number(count[0].total) };
      }, true);
    },
    get(actor: string, rider: string) {
      return withActor(actor, async client => (await client.query<{ result: RiderProfile | null }>('SELECT ev_ferry.customer_service_rider($1) AS result', [rider])).rows[0].result, true);
    },
    own(actor: string) {
      return withActor(actor, async client => (await client.query<{ result: RiderProfile | null }>('SELECT ev_ferry.my_rider_record() AS result')).rows[0].result, true);
    },
    history(actor: string, rider: string) {
      return withActor(actor, async client => (await client.query('SELECT ev_ferry.regular_rider_restrictions($1) AS result', [rider])).rows[0].result, true);
    },
    edit(actor: string, rider: string, name: string) {
      return mutation<RiderProfile | null>(actor, 'SELECT ev_ferry.update_regular_rider($1,$2) AS result', [rider, name]);
    },
    restrict(actor: string, rider: string, expiry: string | null, reason: string) {
      return mutation<RiderProfile | null>(actor, 'SELECT ev_ferry.restrict_regular_rider($1,$2,$3) AS result', [rider, expiry, reason]);
    },
    lift(actor: string, rider: string, restriction: string, reason: string) {
      return mutation<RiderProfile | null>(actor, 'SELECT ev_ferry.lift_regular_rider_restriction($1,$2,$3) AS result', [rider, restriction, reason]);
    },
    registrations(actor: string) {
      return withActor(actor, async client => (await client.query('SELECT ev_ferry.customer_service_registrations() AS result')).rows.map(row => row.result), true);
    },
    challenge(actor: string, challenge: string) {
      return withActor(actor, async client => (await client.query<{ result: RiderChallenge | null }>(
        'SELECT ev_ferry.customer_service_rider_challenge($1) AS result',[challenge])).rows[0].result,true);
    },
    async issue(actor: string | null, id: string, input: RiderChallengeInput, digest: Buffer) {
      if (input.companyId) {
        if (!actor) throw new Error('Company phone verification requires an actor');
        return mutation<RiderChallenge | null>(actor,'SELECT ev_ferry.issue_company_phone_challenge($1,$2,$3,$4,$5,$6) AS result',
          [input.companyId,input.membershipId ?? null,id,input.phone ?? null,digest,input.previous ?? null]);
      }
      const sql = 'SELECT ev_ferry.issue_rider_identity_challenge($1,$2,$3,$4,$5,$6,$7) AS result';
      const values = [id, input.purpose, input.phone ?? null, input.fullName ?? null, input.riderId ?? null, digest, input.previous ?? null];
      return actor ? mutation<RiderChallenge | null>(actor, sql, values)
        : (await pool.query<{ result: RiderChallenge | null }>(sql, values)).rows[0].result;
    },
    async verify(challenge: string, purpose: RiderIdentityPurpose, digest: Buffer) {
      return (await pool.query('SELECT ev_ferry.verify_rider_identity_challenge($1,$2,$3) AS result',
        [challenge, purpose, digest])).rows[0].result as { status: string; riderId?: string } | null;
    },
  };
}
