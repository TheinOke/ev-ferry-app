import type { RiderChallenge, RiderList, RiderProfile, RiderRestrictionHistory } from '../../Models/Rider';
import { requestApi } from './request';

async function request<T>(token: string, path: string, method = 'GET', body?: object): Promise<T> {
  return (await requestApi('/customer-service' + path, { method,
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })).json();
}
const riderPath = (id: string) => '/riders/' + encodeURIComponent(id);
export const listRiders = (token: string, parameters: URLSearchParams) => request<RiderList>(token, '/riders?' + parameters);
export const getRider = (token: string, id: string) => request<RiderProfile>(token, riderPath(id));
export const listRestrictions = (token: string, id: string) => request<RiderRestrictionHistory[]>(token, riderPath(id) + '/restrictions');
export const editRider = (token: string, id: string, fullName: string) => request<RiderProfile>(token, riderPath(id), 'PATCH', { fullName });
export const restrictRider = (token: string, id: string, reason: string, expiresAt: string | null) =>
  request<RiderProfile>(token, riderPath(id) + '/restrictions', 'POST', { reason, expiresAt });
export const liftRestriction = (token: string, id: string, restrictionId: string, reason: string) =>
  request<RiderProfile>(token, riderPath(id) + '/restrictions/' + encodeURIComponent(restrictionId) + '/lift', 'POST', { reason });
export const registerRider = (token: string, fullName: string, phone: string) => request<RiderChallenge>(token, '/registrations', 'POST', { fullName, phone });
export const listRegistrations = (token: string) => request<{ items: RiderChallenge[] }>(token, '/registrations');
export const getRiderChallenge = (token: string, id: string) => request<RiderChallenge>(token, '/identity-challenges/' + encodeURIComponent(id));
export const changeRiderPhone = (token: string, id: string, newPhone: string) => request<RiderChallenge>(token, riderPath(id) + '/phone-change', 'POST', { newPhone });
export const resendRiderChallenge = (token: string, challenge: RiderChallenge) =>
  request<RiderChallenge>(token, (challenge.purpose === 'register_rider' ? '/registrations/' : '/phone-changes/') + encodeURIComponent(challenge.id) + '/resend', 'POST', {});
