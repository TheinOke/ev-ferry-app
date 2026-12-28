/** Checks account permissions and builds authenticated dashboard sessions. */
import { AuthRequestError, checkCustomerServiceAccess, checkDispatchAccess, getAccountAccess } from '../ApiRequests/internal/auth';
import type { AccountAccess, DashboardSession } from '../Models/AccountAccess';

/** Determines whether the account can access the company workspace. */
export function canUseCompanies(access: AccountAccess) {
  return access.companyAccess.all || (access.roles.includes('company_hr') && access.companyAccess.companyIds.length > 0);
}

/** Loads account permissions, checks dispatch access, and rejects accounts without dashboard access. */
export async function loadDashboardSession(token: string, expiresAt: number): Promise<DashboardSession> {
  const access = await getAccountAccess(token);
  let dispatchAllowed = false;
  if (access.roles.some(role => role === 'root_admin' || role === 'dispatcher')) {
    try {
      await checkDispatchAccess(token);
      dispatchAllowed = true;
    } catch (error) {
      if (!(error instanceof AuthRequestError) || error.status !== 403) throw error;
    }
  }
  let customerServiceAllowed = false;
  if (access.roles.some(role => role === 'root_admin' || role === 'rider_support')) {
    try {
      await checkCustomerServiceAccess(token);
      customerServiceAllowed = true;
    } catch (error) {
      if (!(error instanceof AuthRequestError) || error.status !== 403) throw error;
    }
  }
  if (!dispatchAllowed && !canUseCompanies(access) && !customerServiceAllowed) {
    throw new AuthRequestError(403, 'This account does not have admin dashboard access.');
  }
  return { token, expiresAt, access, dispatchAllowed, customerServiceAllowed };
}

/** Returns the API error message or a generic fallback for unexpected errors. */
export function getAuthErrorMessage(error: unknown) {
  return error instanceof AuthRequestError ? error.message : 'Something went wrong. Try again.';
}
