/** Loads paginated scheduling reference data for route and timetable forms. */
import { useEffect, useState } from 'react';
import { listBuses } from '../ApiRequests/internal/buses';
import { listDrivers } from '../ApiRequests/internal/drivers';
import { listLines } from '../ApiRequests/internal/lines';
import { listStops } from '../ApiRequests/internal/stops';
import { listRoutes } from '../ApiRequests/internal/schedules';
import type { Paginated } from '../Models/Schedule';
import { getAuthErrorMessage } from './accountAccess';

type DirectoryQuery = { search: string; status: 'all'; page: number; pageSize: number };
/** Fetches successive pages until every available record has been collected. */
async function allRecords<T>(fetchPage: (query: DirectoryQuery) => Promise<Paginated<T>>): Promise<T[]> {
  const records: T[] = [];
  let page = 1;
  const pageSize = 100;
  do {
    const result = await fetchPage({ search: '', status: 'all', page, pageSize });
    records.push(...result.items);
    if (page * pageSize >= result.total || result.items.length === 0) return records;
    page++;
  } while (true);
}
/** Loads all lines and stops concurrently for route management. */
function fetchRouteDirectory(token: string, signal: AbortSignal) {
  return Promise.all([allRecords(q => listLines(token, q, signal)), allRecords(q => listStops(token, q, signal))])
    .then(([lines, stops]) => ({ lines, stops }));
}
/** Loads all routes, buses, and drivers concurrently for timetable management. */
function fetchTimetableDirectory(token: string, signal: AbortSignal) {
  return Promise.all([allRecords(q => listRoutes(token, q, signal)), allRecords(q => listBuses(token, q, signal)),
    allRecords(q => listDrivers(token, q, signal))]).then(([routes, buses, drivers]) => ({ routes, buses, drivers }));
}
/** Loads reference data and exposes its error and refresh controls, aborting stale requests. */
export function useScheduleDirectory<T>(token: string, load: (token: string, signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setData(null); setError('');
    void load(token, request.signal).then(value => { if (!request.signal.aborted) setData(value); })
      .catch(reason => { if (!request.signal.aborted) setError(getAuthErrorMessage(reason)); });
    return () => request.abort();
  }, [token, load, revision]);
  return { data, error, refresh: () => setRevision(value => value + 1) };
}
/** Provides line and stop reference data through the shared directory hook. */
export const useRouteDirectory = (token: string) => useScheduleDirectory(token, fetchRouteDirectory);
/** Provides route, bus, and driver reference data through the shared directory hook. */
export const useTimetableDirectory = (token: string) => useScheduleDirectory(token, fetchTimetableDirectory);
