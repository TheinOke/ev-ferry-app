/** Wraps route, weekly timetable, and dated departure management API endpoints. */
import type { CreateRouteRequest, UpdateRouteRequest, Route, ScheduleQuery, WeeklyTimetable, CreateWeeklyTimetableRequest,
  UpdateWeeklyTimetableRequest, GenerateDeparturesRequest, GenerateDeparturesResponse, Departure, DepartureQuery,
  ReassignDepartureRequest, Paginated, PublishDepartureRequest } from '../../Models/Schedule';
import { requestApi } from './request';

/** Builds the authorization header for schedule requests. */
function headers(token: string) { return { Authorization: 'Bearer ' + token }; }
/** Builds authenticated JSON request options for schedule mutations. */
function options(token: string, method: 'POST' | 'PATCH', body: object): RequestInit {
  return { method, headers: { ...headers(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
/** Serializes supplied nonempty query values for schedule list requests. */
function queryString(query: object) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.toString();
}
/** Builds a resource path using an encoded record identifier. */
function path(base: string, id: string) { return base + '/' + encodeURIComponent(id); }
/** Sends a schedule GET request and parses its typed response. */
async function read<T>(token: string, url: string, signal?: AbortSignal): Promise<T> {
  return (await requestApi(url, { headers: headers(token), signal })).json();
}
/** Sends a schedule POST or PATCH request and parses its typed response. */
async function write<T>(token: string, url: string, method: 'POST' | 'PATCH', body: object): Promise<T> {
  return (await requestApi(url, options(token, method, body))).json();
}
/** Sends a DELETE request for a schedule resource. */
async function retire(token: string, url: string): Promise<void> {
  await requestApi(url, { method: 'DELETE', headers: headers(token) });
}
/** Retrieves a paginated list of routes using the supplied filters. */
export const listRoutes = (token: string, query: ScheduleQuery, signal?: AbortSignal) =>
  read<Paginated<Route>>(token, '/routes?' + queryString(query), signal);
/** Retrieves the route by its identifier. */
export const getRoute = (token: string, id: string) => read<Route>(token, path('/routes', id));
/** Retrieves the version history of a route. */
export const getRouteVersions = (token: string, id: string, signal?: AbortSignal) =>
  read<{items: Route[]}>(token, path('/routes', id) + '/versions', signal);
/** Creates a route using the supplied details. */
export const createRoute = (token: string, body: CreateRouteRequest) => write<Route>(token, '/routes', 'POST', body);
/** Updates the specified route with the supplied fields. */
export const updateRoute = (token: string, id: string, body: UpdateRouteRequest) => write<Route>(token, path('/routes', id), 'PATCH', body);
/** Requests retirement of the specified route. */
export const retireRoute = (token: string, id: string) => retire(token, path('/routes', id));
/** Retires the specified historical version of a route. */
export const retireRouteVersion = (token: string, routeId: string, versionId: string) =>
  retire(token, path('/routes', routeId) + '/versions/' + encodeURIComponent(versionId));
/** Retrieves a paginated list of weekly timetables using the supplied filters. */
export const listTimetables = (token: string, query: ScheduleQuery, signal?: AbortSignal) =>
  read<Paginated<WeeklyTimetable>>(token, '/weekly-timetables?' + queryString(query), signal);
/** Retrieves the weekly timetable by its identifier. */
export const getTimetable = (token: string, id: string) => read<WeeklyTimetable>(token, path('/weekly-timetables', id));
/** Creates a weekly timetable using the supplied details. */
export const createTimetable = (token: string, body: CreateWeeklyTimetableRequest) => write<WeeklyTimetable>(token, '/weekly-timetables', 'POST', body);
/** Updates the specified weekly timetable with the supplied fields. */
export const updateTimetable = (token: string, id: string, body: UpdateWeeklyTimetableRequest) => write<WeeklyTimetable>(token, path('/weekly-timetables', id), 'PATCH', body);
/** Requests retirement of the specified weekly timetable. */
export const retireTimetable = (token: string, id: string) => retire(token, path('/weekly-timetables', id));
/** Requests dated departures from the timetable for a specified date range. */
export const generateDepartures = (token: string, id: string, body: GenerateDeparturesRequest) =>
  write<GenerateDeparturesResponse>(token, path('/weekly-timetables', id) + '/generate', 'POST', body);
/** Retrieves a paginated list of departures using the supplied filters. */
export const listDepartures = (token: string, query: DepartureQuery, signal?: AbortSignal) =>
  read<Paginated<Departure>>(token, '/departures?' + queryString(query), signal);
/** Retrieves the departure by its identifier. */
export const getDeparture = (token: string, id: string) => read<Departure>(token, path('/departures', id));
/** Updates the bus and driver assigned to a dated departure. */
export const reassignDeparture = (token: string, id: string, body: ReassignDepartureRequest) =>
  write<Departure>(token, path('/departures', id) + '/assignment', 'PATCH', body);
/** Requests cancellation of the selected departure. */
export const cancelDeparture = (token: string, id: string) => write<Departure>(token, path('/departures', id) + '/cancel', 'POST', {});
/** Publishes a draft departure with the supplied seat allocation. */
export const publishDeparture = (token: string, id: string, body: PublishDepartureRequest) =>
  write<Departure>(token, path('/departures', id) + '/publish', 'POST', body);
