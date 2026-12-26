/** Loads route version history with cancellation, error handling, and retry support. */
import { useEffect, useState } from 'react';
import { getRouteVersions } from '../ApiRequests/internal/schedules';
import type { Route } from '../Models/Schedule';
import { getAuthErrorMessage } from './accountAccess';

/** Fetches versions for the selected route and exposes loading, error, and retry state. */
export function useRouteHistory(token: string, routeId: string) {
  const [history, setHistory] = useState<{ routeId: string; versions: Route[]; error: string } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!routeId) return;
    const request = new AbortController();
    void getRouteVersions(token, routeId, request.signal).then(({items}) => {
      if (!request.signal.aborted) setHistory({routeId,versions:items,error:''});
    }).catch(reason => {
      if (!request.signal.aborted) setHistory({routeId,versions:[],error:getAuthErrorMessage(reason)});
    });
    return () => request.abort();
  }, [token,routeId,revision]);
  const current = history?.routeId===routeId ? history : null;
  return { versions:current?.versions??[], loading:!!routeId&&!current, error:current?.error??'',
    retry:()=>{setHistory(null);setRevision(value=>value+1);} };
}
