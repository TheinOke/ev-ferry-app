/** Wraps the authenticated stop management API endpoints. */
import type { CreateStopRequest, Stop, StopListResponse, ListStopsQuery, UpdateStopRequest } from '../../Models/Stop';
import { requestApi } from './request';

/** Builds the bearer authorization header. */
function authorization(token: string) { return { Authorization: `Bearer ${token}` }; }

/** Builds authenticated JSON POST or PATCH request options. */
function bodyOptions(token: string, method: 'POST' | 'PATCH', body: CreateStopRequest | UpdateStopRequest): RequestInit {
  return { method, headers: { ...authorization(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

/** Retrieves a paginated list of stops using the supplied filters. */
export async function listStops(token: string, query: ListStopsQuery, signal?: AbortSignal): Promise<StopListResponse> {
  const params = new URLSearchParams();
  if (query.search) params.set('search', query.search);
  if (query.status) params.set('status', query.status);
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));
  return (await requestApi(`/stops?${params}`, { headers: authorization(token), signal })).json();
}

/** Retrieves the stop by its identifier. */
export async function getStop(token: string, id: string): Promise<Stop> {
  return (await requestApi(`/stops/${encodeURIComponent(id)}`, { headers: authorization(token) })).json();
}

/** Creates a stop using the supplied details. */
export async function createStop(token: string, body: CreateStopRequest): Promise<Stop> {
  return (await requestApi('/stops', bodyOptions(token, 'POST', body))).json();
}

/** Updates the specified stop with the supplied fields. */
export async function updateStop(token: string, id: string, body: UpdateStopRequest): Promise<Stop> {
  return (await requestApi(`/stops/${encodeURIComponent(id)}`, bodyOptions(token, 'PATCH', body))).json();
}

/** Requests retirement of the specified stop. */
export async function retireStop(token: string, id: string): Promise<void> {
  await requestApi(`/stops/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authorization(token) });
}
