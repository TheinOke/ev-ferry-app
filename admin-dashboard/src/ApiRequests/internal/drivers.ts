/** Wraps the authenticated driver management and phone change API endpoints. */
import type { Driver, DriverListResponse, CreateDriverRequest, ListDriversQuery, UpdateDriverRequest, ChangeDriverPhoneRequest } from '../../Models/Driver';
import { requestApi } from './request';

/** Builds the bearer authorization header. */
function authorization(token: string) { return { Authorization: `Bearer ${token}` }; }

/** Builds authenticated JSON POST or PATCH request options. */
function bodyOptions(token: string, method: 'POST' | 'PATCH', body: CreateDriverRequest | UpdateDriverRequest | ChangeDriverPhoneRequest): RequestInit {
  return { method, headers: { ...authorization(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

/** Retrieves a paginated list of drivers using the supplied filters. */
export async function listDrivers(token: string, query: ListDriversQuery, signal?: AbortSignal): Promise<DriverListResponse> {
  const params = new URLSearchParams();
  if (query.search) params.set('search', query.search);
  if (query.status) params.set('status', query.status);
  if (query.available !== undefined) params.set('available', String(query.available));
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));
  return (await requestApi(`/drivers?${params}`, { headers: authorization(token), signal })).json();
}

/** Retrieves the driver by its identifier. */
export async function getDriver(token: string, id: string): Promise<Driver> {
  return (await requestApi(`/drivers/${encodeURIComponent(id)}`, { headers: authorization(token) })).json();
}

/** Creates a driver using the supplied details. */
export async function createDriver(token: string, body: CreateDriverRequest): Promise<Driver> {
  return (await requestApi('/drivers', bodyOptions(token, 'POST', body))).json();
}

/** Updates the specified driver with the supplied fields. */
export async function updateDriver(token: string, id: string, body: UpdateDriverRequest): Promise<Driver> {
  return (await requestApi(`/drivers/${encodeURIComponent(id)}`, bodyOptions(token, 'PATCH', body))).json();
}

/** Updates the registered phone number for the selected driver. */
export async function changeDriverPhone(token: string, id: string, body: ChangeDriverPhoneRequest): Promise<Driver> {
  return (await requestApi(`/drivers/${encodeURIComponent(id)}/phone`, bodyOptions(token, 'PATCH', body))).json();
}

/** Requests retirement of the specified driver. */
export async function retireDriver(token: string, id: string): Promise<void> {
  await requestApi(`/drivers/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authorization(token) });
}
