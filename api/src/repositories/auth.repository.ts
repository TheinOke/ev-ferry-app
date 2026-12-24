import type { Pool } from 'pg';

export type ChallengeIssue = 'issued' | 'ineligible' | 'limited';

export interface AccountAccess {
  sub: string;
  roles: string[];
  companyAccess: { all: boolean; companyIds: string[] };
}

export function createAuthRepository(database: Pool) {
  return {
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
