import type { CreateRouteRequest, UpdateRouteRequest, Route, ScheduleQuery, WeeklyTimetable, CreateWeeklyTimetableRequest,
  UpdateWeeklyTimetableRequest, GenerateDeparturesRequest, GenerateDeparturesResponse, Departure, DepartureQuery,
  ReassignDepartureRequest, Paginated, PublishDepartureRequest } from '../../Models/Schedule';
import { requestApi } from './request';

function headers(token: string) { return { Authorization: 'Bearer ' + token }; }
function options(token: string, method: 'POST' | 'PATCH', body: object): RequestInit {
  return { method, headers: { ...headers(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
function queryString(query: object) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.toString();
}
function path(base: string, id: string) { return base + '/' + encodeURIComponent(id); }
async function read<T>(token: string, url: string, signal?: AbortSignal): Promise<T> {
  return (await requestApi(url, { headers: headers(token), signal })).json();
}
async function write<T>(token: string, url: string, method: 'POST' | 'PATCH', body: object): Promise<T> {
  return (await requestApi(url, options(token, method, body))).json();
}
async function retire(token: string, url: string): Promise<void> {
  await requestApi(url, { method: 'DELETE', headers: headers(token) });
}
export const listRoutes = (token: string, query: ScheduleQuery, signal?: AbortSignal) =>
  read<Paginated<Route>>(token, '/routes?' + queryString(query), signal);
export const getRoute = (token: string, id: string) => read<Route>(token, path('/routes', id));
export const getRouteVersions = (token: string, id: string, signal?: AbortSignal) =>
  read<{items: Route[]}>(token, path('/routes', id) + '/versions', signal);
export const createRoute = (token: string, body: CreateRouteRequest) => write<Route>(token, '/routes', 'POST', body);
export const updateRoute = (token: string, id: string, body: UpdateRouteRequest) => write<Route>(token, path('/routes', id), 'PATCH', body);
export const retireRoute = (token: string, id: string) => retire(token, path('/routes', id));
export const retireRouteVersion = (token: string, routeId: string, versionId: string) =>
  retire(token, path('/routes', routeId) + '/versions/' + encodeURIComponent(versionId));
export const listTimetables = (token: string, query: ScheduleQuery, signal?: AbortSignal) =>
  read<Paginated<WeeklyTimetable>>(token, '/weekly-timetables?' + queryString(query), signal);
export const getTimetable = (token: string, id: string) => read<WeeklyTimetable>(token, path('/weekly-timetables', id));
export const createTimetable = (token: string, body: CreateWeeklyTimetableRequest) => write<WeeklyTimetable>(token, '/weekly-timetables', 'POST', body);
export const updateTimetable = (token: string, id: string, body: UpdateWeeklyTimetableRequest) => write<WeeklyTimetable>(token, path('/weekly-timetables', id), 'PATCH', body);
export const retireTimetable = (token: string, id: string) => retire(token, path('/weekly-timetables', id));
export const generateDepartures = (token: string, id: string, body: GenerateDeparturesRequest) =>
  write<GenerateDeparturesResponse>(token, path('/weekly-timetables', id) + '/generate', 'POST', body);
export const listDepartures = (token: string, query: DepartureQuery, signal?: AbortSignal) =>
  read<Paginated<Departure>>(token, '/departures?' + queryString(query), signal);
export const getDeparture = (token: string, id: string) => read<Departure>(token, path('/departures', id));
export const reassignDeparture = (token: string, id: string, body: ReassignDepartureRequest) =>
  write<Departure>(token, path('/departures', id) + '/assignment', 'PATCH', body);
export const cancelDeparture = (token: string, id: string) => write<Departure>(token, path('/departures', id) + '/cancel', 'POST', {});
export const publishDeparture = (token: string, id: string, body: PublishDepartureRequest) =>
  write<Departure>(token, path('/departures', id) + '/publish', 'POST', body);
