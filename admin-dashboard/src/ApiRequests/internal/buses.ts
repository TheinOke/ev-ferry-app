/** Wraps the authenticated bus management API endpoints. */
import type { Bus, BusListResponse, CreateBusRequest, ListBusesQuery, UpdateBusRequest } from '../../Models/Bus';
import { requestApi } from './request';

/** Builds the bearer authorization header. */
function authorization(token: string) { return { Authorization: `Bearer ${token}` }; }

/** Builds authenticated JSON POST or PATCH request options. */
function bodyOptions(token: string, method: 'POST' | 'PATCH', body: CreateBusRequest | UpdateBusRequest): RequestInit {
  return { method, headers: { ...authorization(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

/** Retrieves a paginated list of buses using the supplied filters. */
export async function listBuses(token: string, query: ListBusesQuery, signal?: AbortSignal): Promise<BusListResponse> {
  const params = new URLSearchParams();
  if (query.search) params.set('search', query.search);
  if (query.status) params.set('status', query.status);
  if (query.available !== undefined) params.set('available', String(query.available));
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));
  return (await requestApi(`/buses?${params}`, { headers: authorization(token), signal })).json();
}

/** Retrieves the bus by its identifier. */
export async function getBus(token: string, id: string): Promise<Bus> {
  return (await requestApi(`/buses/${encodeURIComponent(id)}`, { headers: authorization(token) })).json();
}

/** Creates a bus using the supplied details. */
export async function createBus(token: string, body: CreateBusRequest): Promise<Bus> {
  return (await requestApi('/buses', bodyOptions(token, 'POST', body))).json();
}

/** Updates the specified bus with the supplied fields. */
export async function updateBus(token: string, id: string, body: UpdateBusRequest): Promise<Bus> {
  return (await requestApi(`/buses/${encodeURIComponent(id)}`, bodyOptions(token, 'PATCH', body))).json();
}

/** Requests retirement of the specified bus. */
export async function retireBus(token: string, id: string): Promise<void> {
  await requestApi(`/buses/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authorization(token) });
}
