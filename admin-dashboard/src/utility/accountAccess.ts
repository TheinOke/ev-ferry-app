import { AuthRequestError, checkDispatchAccess, getAccountAccess } from '../ApiRequests/internal/auth';
import type { AccountAccess, DashboardSession } from '../Models/AccountAccess';

export function canUseCompanies(access: AccountAccess) {
  return access.companyAccess.all || (access.roles.includes('company_hr') && access.companyAccess.companyIds.length > 0);
}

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
  if (!dispatchAllowed && !canUseCompanies(access)) {
    throw new AuthRequestError(403, 'This account does not have admin dashboard access.');
  }
  return { token, expiresAt, access, dispatchAllowed };
}

export function getAuthErrorMessage(error: unknown) {
  return error instanceof AuthRequestError ? error.message : 'Something went wrong. Try again.';
}
