/** Collects recurring timetable assignments, weekdays, and stop times for a route version. */
import { useState, type FormEvent } from 'react';
import type { Bus } from '../Models/Bus';
import type { Driver } from '../Models/Driver';
import type { CreateWeeklyTimetableRequest, Route, WeeklyTimetable, UpdateWeeklyTimetableRequest } from '../Models/Schedule';
import { secondsFromTime, serviceLabels, serviceWindowBounds, serviceWindowLabel, weekdayLabels } from '../utility/scheduleFormats';
import { useRouteHistory } from '../utility/useRouteHistory';
import { RouteMap } from './RouteMap';
import { AssetFields, availableBus, availableDriver } from './ScheduleAssetFields';

/** Renders recurring scheduling fields and validates stop times against the route's service window. */
export function WeeklyTimetableForm({ token, timetable, routes, buses, drivers, busy, onSave, onCancel }: {
  token:string; timetable?:WeeklyTimetable; routes:Route[]; buses:Bus[]; drivers:Driver[]; busy:boolean;
  onSave:(values:CreateWeeklyTimetableRequest, updates?:UpdateWeeklyTimetableRequest)=>void; onCancel:()=>void;
}) {
  const [routeId,setRouteId]=useState(timetable?.routeId??'');
  const [versionId,setVersionId]=useState(timetable?.routeVersionId??'');
  const [busId,setBusId]=useState(timetable?.busId??'');
  const [driverId,setDriverId]=useState(timetable?.driverId??'');
  const [weekdays,setWeekdays]=useState<number[]>(timetable?.weekdays??[1,2,3,4,5]);
  const [times,setTimes]=useState<Record<string,string>>(Object.fromEntries(timetable?.stopTimes.map(t=>[t.routeStopId,t.scheduledTime])??[]));
  const [reviewed,setReviewed]=useState(false);
  const history=useRouteHistory(token,routeId);
  const latest=history.versions.find(v=>v.latest)??routes.find(r=>r.id===routeId);
  const pattern=history.versions.find(v=>v.routeVersionId===versionId)??(latest?.routeVersionId===versionId?latest:undefined);
  const switching=!!timetable&&versionId!==timetable.routeVersionId;
  const stopTimes=pattern?.stops.map(stop=>({routeStopId:stop.id,scheduledTime:times[stop.id]??''}))??[];
  const seconds=stopTimes.map(t=>secondsFromTime(t.scheduledTime));
  const validTimes=seconds.length>=2&&seconds.every((value,i)=>Number.isFinite(value)&&(i===0||value>seconds[i-1]));
  const windowBounds=pattern?serviceWindowBounds(pattern):null;
  const withinWindow=!!windowBounds&&seconds.every(value=>value>=windowBounds[0]&&value<=windowBounds[1]);
  const valid=!!pattern&&pattern.status==='active'&&(!!timetable||pattern.routeVersionId===latest?.routeVersionId)&&validTimes&&withinWindow&&weekdays.length>0&&
    buses.some(b=>b.id===busId&&availableBus(b))&&drivers.some(d=>d.id===driverId&&availableDriver(d))&&(!switching||reviewed);

  /** Selects a route and resets stop times and version review state. */
  function changeRoute(id:string) {
    setRouteId(id);setVersionId(routes.find(r=>r.id===id)?.routeVersionId??'');setTimes({});setReviewed(false);
  }
  /** Selects the latest route version and clears stop times for review. */
  function switchVersion() {
    if (!latest) return;
    setVersionId(latest.routeVersionId);setTimes({});setReviewed(false);
  }
  /** Restores the timetable's saved route version and stop times. */
  function restoreVersion() {
    if(!timetable)return;
    setVersionId(timetable.routeVersionId);setTimes(Object.fromEntries(timetable.stopTimes.map(t=>[t.routeStopId,t.scheduledTime])));
    setReviewed(false);
  }
  /** Submits validated weekdays, assignments, route version, and ordered stop times. */
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy||!valid) return;
    const update={routeVersionId:versionId,busId,driverId,weekdays:[...weekdays].sort((a,b)=>a-b),stopTimes};
    onSave({routeId,...update},update);
  }
  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    {!routes.some(r=>r.status==='active')&&<p className="form-error">Create an active route before adding a weekly timetable.</p>}
    {timetable&&<p className="form-notice">Changes apply to newly generated departures. Existing scheduled trips and assignments stay intact.</p>}
    <div className="line-form-fields">
      <label>Route<select required disabled={busy||!!timetable} value={routeId} onChange={e=>changeRoute(e.target.value)}>
        <option value="">Select route</option>
        {routes.filter(r=>r.status==='active'||r.id===routeId).map(r=><option key={r.id} value={r.id} disabled={!timetable&&!serviceWindowBounds(r)}>{r.name} · {serviceLabels[r.serviceType]} · {serviceWindowLabel(r)}</option>)}
        {timetable&&!routes.some(r=>r.id===routeId)&&<option value={routeId}>{timetable.routeName}</option>}
      </select></label>
      <div><p className="text-sm font-medium text-slate-800">Route version</p><p className="mt-2 text-sm">{pattern?'Version '+pattern.version:routeId?'Loading version…':'Select a route first'}</p>
        {pattern&&<p className="muted">Service window {serviceWindowLabel(pattern)}</p>}
        {!timetable&&latest&&latest.routeVersionId!==versionId&&<button type="button" className="secondary-button mt-2" disabled={busy} onClick={switchVersion}>Use latest version {latest.version}</button>}
        {timetable&&latest&&latest.routeVersionId!==timetable.routeVersionId&&!switching&&<button type="button" className="secondary-button mt-2" disabled={busy||latest.status!=='active'} onClick={switchVersion}>Review version {latest.version}</button>}
        {switching&&<button type="button" className="secondary-button mt-2" disabled={busy} onClick={restoreVersion}>Keep version {timetable?.routeVersion}</button>}
      </div>
      <AssetFields buses={buses} drivers={drivers} busId={busId} driverId={driverId} setBus={setBusId} setDriver={setDriverId} disabled={busy}/>
    </div>
    {history.error&&<div><p className="form-error" role="alert">{history.error}</p><button type="button" className="secondary-button mt-2" onClick={history.retry}>Retry route versions</button></div>}
    <fieldset className="schedule-fieldset">
      <legend>Operating weekdays</legend>
      <div className="schedule-weekdays">{weekdayLabels.map((day,i)=><label key={day} className="schedule-day">
        <input type="checkbox" checked={weekdays.includes(i+1)} disabled={busy} onChange={e=>setWeekdays(current=>e.target.checked?[...current,i+1]:current.filter(value=>value!==i+1))}/>{day}
      </label>)}</div>
    </fieldset>
    {switching&&<p className="form-notice">Review every stop and enter its scheduled time for the new route version.</p>}
    {pattern&&<>
      {!windowBounds&&<p className="form-error">Configure the route's service window and review the latest version before scheduling.</p>}
      <fieldset className="schedule-fieldset">
        <legend>Scheduled stop times</legend><p className="muted text-xs mb-3">All stops must fall within {serviceWindowLabel(pattern)}. Enter Yangon local time (07:00); use 24:00–47:59 for the next day. Each stop time must be later than the previous one.</p>
        {pattern.stops.map(stop=><div className="schedule-time-row" key={stop.id}>
          <span className="schedule-stop-number">{stop.position}</span><span className="flex-1 text-sm">{stop.name}</span>
          <label>Time for {stop.name}<input aria-label={'Time for stop '+stop.position+' '+stop.name} required inputMode="text" placeholder="07:00" value={times[stop.id]??''} disabled={busy}
            onChange={e=>{setTimes(current=>({...current,[stop.id]:e.target.value}));setReviewed(false);}}/></label>
        </div>)}
        {stopTimes.every(t=>t.scheduledTime)&&!validTimes&&<p className="form-error mt-3">Enter valid, strictly increasing stop times.</p>}
        {validTimes&&windowBounds&&!withinWindow&&<p className="form-error mt-3">All scheduled stop times must fall within the selected service window.</p>}
      </fieldset>
      <RouteMap stops={pattern.stops}/>
    </>}
    {switching&&<label className="schedule-check"><input type="checkbox" checked={reviewed} disabled={busy||!validTimes||!withinWindow} onChange={e=>setReviewed(e.target.checked)}/>I have reviewed the new stop sequence, service window and scheduled times.</label>}
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy||!valid}>{busy?'Saving…':timetable?'Save timetable':'Create timetable'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
