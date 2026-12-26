import type { Pool } from 'pg';

export type ChallengeIssue = 'issued' | 'ineligible' | 'limited';

export interface AccountAccess {
  sub: string;
  sessionVersion: number;
  roles: string[];
  companyAccess: { all: boolean; companyIds: string[] };
}

export function createAuthRepository(database: Pool) {
  return {
    async isRevoked(accountId: string, tokenId: string): Promise<boolean> {
      const { rows } = await database.query<{ revoked: boolean }>(
        'SELECT ev_ferry.is_access_token_revoked($1, $2) AS revoked', [accountId, tokenId],
      );
      return rows[0].revoked;
    },
    async revoke(accountId: string, tokenId: string, expiresAt: Date): Promise<void> {
      await database.query('SELECT ev_ferry.revoke_access_token($1, $2, $3)', [accountId, tokenId, expiresAt]);
    },
    async listCompanies(access: AccountAccess): Promise<Array<{ id: string; name: string }>> {
      const client = await database.connect();
      try {
        await client.query('BEGIN READ ONLY');
        await client.query("SELECT set_config('ev_ferry.account_id', $1, true)", [access.sub]);
        const { rows } = await client.query<{ id: string; name: string }>(
          `SELECT id, name FROM ev_ferry.companies
           WHERE retired_at IS NULL AND ($1::boolean OR id = ANY($2::uuid[]))
           ORDER BY lower(name), name, id`,
          [access.companyAccess.all, access.companyAccess.companyIds],
        );
        await client.query('COMMIT');
        client.release();
        return rows;
      } catch (error) {
        client.release(true);
        throw error;
      }
    },
    async getAccess(accountId: string): Promise<AccountAccess | null> {
      const { rows } = await database.query<{ access: AccountAccess | null }>(
        'SELECT ev_ferry.account_access($1) AS access', [accountId],
      );
      return rows[0].access;
    },
    async issue(phone: string, digest: Buffer): Promise<ChallengeIssue> {
      const { rows } = await database.query<{ result: ChallengeIssue }>(
        'SELECT ev_ferry.issue_sign_in_challenge($1, $2) AS result', [phone, digest],
      );
      return rows[0].result;
    },
    async verify(phone: string, digest: Buffer): Promise<AccountAccess | null> {
      const { rows } = await database.query<{ access: AccountAccess | null }>(
        'SELECT ev_ferry.verify_sign_in_challenge($1, $2) AS access', [phone, digest],
      );
      return rows[0].access;
    },
  };
}
