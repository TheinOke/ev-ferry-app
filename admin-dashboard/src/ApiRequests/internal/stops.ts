import type { CreateStopRequest, Stop, StopListResponse, ListStopsQuery, UpdateStopRequest } from '../../Models/Stop';
import { requestApi } from './request';

function authorization(token: string) { return { Authorization: `Bearer ${token}` }; }

function bodyOptions(token: string, method: 'POST' | 'PATCH', body: CreateStopRequest | UpdateStopRequest): RequestInit {
  return { method, headers: { ...authorization(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export async function listStops(token: string, query: ListStopsQuery, signal?: AbortSignal): Promise<StopListResponse> {
  const params = new URLSearchParams();
  if (query.search) params.set('search', query.search);
  if (query.status) params.set('status', query.status);
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));
  return (await requestApi(`/stops?${params}`, { headers: authorization(token), signal })).json();
}

export async function getStop(token: string, id: string): Promise<Stop> {
  return (await requestApi(`/stops/${encodeURIComponent(id)}`, { headers: authorization(token) })).json();
}

export async function createStop(token: string, body: CreateStopRequest): Promise<Stop> {
  return (await requestApi('/stops', bodyOptions(token, 'POST', body))).json();
}

export async function updateStop(token: string, id: string, body: UpdateStopRequest): Promise<Stop> {
  return (await requestApi(`/stops/${encodeURIComponent(id)}`, bodyOptions(token, 'PATCH', body))).json();
}

export async function retireStop(token: string, id: string): Promise<void> {
  await requestApi(`/stops/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authorization(token) });
}
