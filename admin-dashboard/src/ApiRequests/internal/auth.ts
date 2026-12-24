import type { AccessToken, AccountAccess } from '../../Models/AccountAccess';
import type { Company } from '../../Models/Company';

export class AuthRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, { ...options, cache: 'no-store' });
  } catch {
    throw new AuthRequestError(0, 'Could not reach the sign-in service. Try again.');
  }
  if (!response.ok) {
    const body: { error?: string } | null = await response.json().catch(() => null);
    throw new AuthRequestError(response.status, body?.error ?? 'The sign-in service is unavailable.');
  }
  return response.json() as Promise<T>;
}

function postJson<T>(path: string, body: object) {
  return request<T>(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

function authorizedRequest<T>(path: string, token: string) {
  return request<T>(path, { headers: { Authorization: `Bearer ${token}` } });
}

export const requestOtp = (phone: string) => postJson<{ otp: string }>('/sign-in', { phone });
export const verifyOtp = (phone: string, otp: string) => postJson<AccessToken>('/verify-otp', { phone, otp });
export const getAccountAccess = (token: string) => authorizedRequest<AccountAccess>('/me', token);
export const checkDispatchAccess = (token: string) => authorizedRequest<{ allowed: true }>('/dispatch-access', token);
export const getCompanies = (token: string) => authorizedRequest<{ companies: Company[] }>('/companies', token);
export const signOut = (token: string) => request<{ signedOut: true }>('/sign-out', {
  method: 'POST', headers: { Authorization: `Bearer ${token}` },
});
