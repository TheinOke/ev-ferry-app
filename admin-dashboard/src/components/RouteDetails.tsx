/** Displays route details and supports viewing and retiring historical route versions. */
import { useEffect, useState } from 'react';
import { getRouteVersions, retireRouteVersion } from '../ApiRequests/internal/schedules';
import type { Route } from '../Models/Schedule';
import { getAuthErrorMessage } from '../utility/accountAccess';
import { serviceLabels, serviceWindowLabel } from '../utility/scheduleFormats';
import { RouteMap } from './RouteMap';

/** Displays the selected route version and the controls for its history and retirement. */
export function RouteDetails({ token, route, onClose, onChanged }: {
  token: string; route: Route; onClose: () => void; onChanged: () => void;
}) {
  const [versions, setVersions] = useState<Route[] | null>(null);
  const [versionId, setVersionId] = useState(route.routeVersionId);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    void getRouteVersions(token, route.id, request.signal).then(data => {
      if (!request.signal.aborted) setVersions(data.items);
    }).catch(reason => { if (!request.signal.aborted) setError(getAuthErrorMessage(reason)); });
    return () => request.abort();
  }, [token,route.id,revision]);
  const selected = versions?.find(v=>v.routeVersionId===versionId) ?? route;
  /** Retires the selected route version and refreshes route history and the parent view. */
  async function retireVersion() {
    setBusy(true); setError('');
    try {
      await retireRouteVersion(token, route.id, selected.routeVersionId);
      setConfirm(false); setRevision(value=>value+1); onChanged();
    } catch (reason) { setError(getAuthErrorMessage(reason)); }
    finally { setBusy(false); }
  }
  return <div className="mt-4 grid gap-4">
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="line-form-fields line-form">
      <label>Route version<select value={versionId} disabled={busy||!versions} onChange={e=>{setVersionId(e.target.value);setConfirm(false);setError('');}}>
        {(versions??[route]).map(v=><option key={v.routeVersionId} value={v.routeVersionId}>Version {v.version}{v.latest?' (latest)':''}{v.status==='retired'?' · Retired':''}</option>)}
      </select></label>
      {selected.status==='active' && !selected.latest && <div className="self-end">
        <button className="secondary-button" disabled={busy||selected.retirementLocked} onClick={()=>setConfirm(true)}>Retire this version</button>
        {selected.retirementLocked && <p className="muted text-xs mt-2">Resolve active dependencies before retiring this version.</p>}
      </div>}
    </div>
    {confirm && <div className="schedule-confirmation">
      <p>Retire version {selected.version}? Existing history will be preserved.</p>
      <div className="flex gap-2 mt-3"><button className="line-danger-button" disabled={busy} onClick={()=>void retireVersion()}>Retire version</button>
        <button className="secondary-button" disabled={busy} onClick={()=>setConfirm(false)}>Cancel</button></div>
    </div>}
    <dl className="line-details">
      <div><dt>Route</dt><dd>{selected.name}</dd></div><div><dt>Line</dt><dd>{selected.lineName}</dd></div>
      <div><dt>Service</dt><dd>{serviceLabels[selected.serviceType]}</dd></div><div><dt>Status</dt><dd className="capitalize">{selected.status}</dd></div>
      <div><dt>Service window (Yangon)</dt><dd>{serviceWindowLabel(selected)}</dd></div>
      <div><dt>Description</dt><dd>{selected.description??'—'}</dd></div><div><dt>Dependencies</dt><dd>{selected.retirementLocked?'Active dependencies':'No active dependencies'}</dd></div>
    </dl>
    <ol className="schedule-stop-list">{selected.stops.map(stop=><li key={stop.id}><span className="schedule-stop-number">{stop.position}</span>{stop.name}</li>)}</ol>
    <RouteMap stops={selected.stops}/>
    <div><button className="secondary-button" disabled={busy} onClick={onClose}>Close</button></div>
  </div>;
}
