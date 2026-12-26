/** Wraps the authenticated line management API endpoints. */
import type { CreateLineRequest, Line, LineListResponse, ListLinesQuery, UpdateLineRequest } from '../../Models/Line';
import { requestApi } from './request';

/** Builds the bearer authorization header. */
function authorization(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/** Builds authenticated JSON POST or PATCH request options. */
function bodyOptions(token: string, method: 'POST' | 'PATCH', body: CreateLineRequest | UpdateLineRequest): RequestInit {
  return { method, headers: { ...authorization(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

/** Retrieves a paginated list of lines using the supplied filters. */
export async function listLines(token: string, query: ListLinesQuery, signal?: AbortSignal): Promise<LineListResponse> {
  const params = new URLSearchParams();
  if (query.search) params.set('search', query.search);
  if (query.status) params.set('status', query.status);
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));
  const response = await requestApi(`/lines?${params}`, { headers: authorization(token), signal });
  return response.json();
}

/** Retrieves the line by its identifier. */
export async function getLine(token: string, id: string): Promise<Line> {
  const response = await requestApi(`/lines/${encodeURIComponent(id)}`, { headers: authorization(token) });
  return response.json();
}

/** Creates a line using the supplied details. */
export async function createLine(token: string, body: CreateLineRequest): Promise<Line> {
  return (await requestApi('/lines', bodyOptions(token, 'POST', body))).json();
}

/** Updates the specified line with the supplied fields. */
export async function updateLine(token: string, id: string, body: UpdateLineRequest): Promise<Line> {
  return (await requestApi(`/lines/${encodeURIComponent(id)}`, bodyOptions(token, 'PATCH', body))).json();
}

/** Requests retirement of the specified line. */
export async function retireLine(token: string, id: string): Promise<void> {
  await requestApi(`/lines/${encodeURIComponent(id)}`, { method: 'DELETE', headers: authorization(token) });
}
