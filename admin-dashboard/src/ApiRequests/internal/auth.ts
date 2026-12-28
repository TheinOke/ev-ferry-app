/** Wraps the authentication, account access, company directory, and sign-out endpoints. */
import type { AccessToken, AccountAccess } from '../../Models/AccountAccess';
import type { Company } from '../../Models/Company';
import { requestApi } from './request';

export { ApiRequestError as AuthRequestError } from './request';

/** Sends an authentication request and parses its typed JSON response. */
async function request<T>(path: string, options: RequestInit): Promise<T> {
  const response = await requestApi(`/auth${path}`, options, {
    network: 'Could not reach the sign-in service. Try again.', failure: 'The sign-in service is unavailable.',
  });
  return response.json() as Promise<T>;
}

/** Sends a JSON POST request to an authentication endpoint. */
function postJson<T>(path: string, body: object) {
  return request<T>(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

/** Sends an authenticated request using the bearer token. */
function authorizedRequest<T>(path: string, token: string) {
  return request<T>(path, { headers: { Authorization: `Bearer ${token}` } });
}

/** Requests a sign-in OTP for the supplied phone number. */
export const requestOtp = (phone: string) => postJson<{ otp: string }>('/sign-in', { phone });
/** Verifies the phone and OTP challenge and returns the access token. */
export const verifyOtp = (phone: string, otp: string) => postJson<AccessToken>('/verify-otp', { phone, otp });
/** Retrieves role and company grants for the authenticated account. */
export const getAccountAccess = (token: string) => authorizedRequest<AccountAccess>('/me', token);
/** Checks whether the authenticated account can use dispatch endpoints. */
export const checkDispatchAccess = (token: string) => authorizedRequest<{ allowed: true }>('/dispatch-access', token);
/** Checks whether the authenticated account can use Customer Service. */
export const checkCustomerServiceAccess = (token: string) => authorizedRequest<{ allowed: true }>('/customer-service-access', token);
/** Retrieves the company directory accessible to the authenticated account. */
export const getCompanies = (token: string) => authorizedRequest<{ companies: Company[] }>('/companies', token);
/** Submits the sign-out request for the current access token. */
export const signOut = (token: string) => request<{ signedOut: true }>('/sign-out', {
  method: 'POST', headers: { Authorization: `Bearer ${token}` },
});
