/** Collects route details, service windows, and ordered stops. */
import { useState, type FormEvent } from 'react';
import type { Line } from '../Models/Line';
import type { Stop } from '../Models/Stop';
import type { CreateRouteRequest, Route, ServiceType, UpdateRouteRequest } from '../Models/Schedule';
import { serviceLabels, serviceWindowBounds } from '../utility/scheduleFormats';
import { RouteMap } from './RouteMap';

/** Renders route fields, ordered stops, service windows, and the route map preview. */
export function RouteForm({ route, lines, stops, busy, onSave, onCancel }: {
  route?: Route; lines: Line[]; stops: Stop[]; busy: boolean;
  onSave: (values: CreateRouteRequest, updates?: UpdateRouteRequest) => void; onCancel: () => void;
}) {
  const [lineId, setLineId] = useState(route?.lineId ?? '');
  const [name, setName] = useState(route?.name ?? '');
  const [serviceType, setServiceType] = useState<ServiceType>(route?.serviceType ?? 'morning');
  const [startsAt, setStartsAt] = useState(route?.startsAt ?? '');
  const [endsAt, setEndsAt] = useState(route?.endsAt ?? '');
  const [description, setDescription] = useState(route?.description ?? '');
  const [ordered, setOrdered] = useState<string[]>(route?.stops.map(s => s.stopId) ?? ['', '']);
  const activeStops = stops.filter(stop => stop.status === 'active');
  const activeLines = lines.filter(line => line.status === 'active');
  const selectedStops = ordered.flatMap(id => {
    const stop = stops.find(item => item.id === id);
    return stop ? [stop] : [];
  });
  const windowBounds = serviceWindowBounds({startsAt, endsAt});
  const valid = name.trim() !== '' && !!lineId && !!windowBounds && ordered.length >= 2 &&
    ordered.every(id => activeStops.some(stop => stop.id === id));
  /** Moves a selected stop one position in the requested direction when within bounds. */
  function move(index: number, offset: number) {
    setOrdered(current => {
      const next = [...current], target = index + offset;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }
  /** Validates the route fields and submits the service window and ordered stops. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !valid) return;
    const changes = { name: name.trim(), startsAt, endsAt, description: description.trim() || null, stops: ordered.map((stopId, i) => ({stopId, position:i+1})) };
    onSave({ lineId, serviceType, ...changes }, changes);
  }
  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    {route && <p className="form-notice">Editing version {route.version} creates a new route version when hours, details or stops change. Existing departures and weekly timetables retain their current versions.</p>}
    {(!activeLines.length || activeStops.length < 2) && <p className="form-error">Create an active line and at least two active stops before adding a route.</p>}
    <div className="line-form-fields">
      <label>Route name<input autoFocus required value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
      <label>Line<select required value={lineId} disabled={busy || !!route} onChange={e => setLineId(e.target.value)}>
        <option value="">Select line</option>
        {(route ? lines.filter(l=>l.id===route.lineId) : activeLines).map(l => <option key={l.id} value={l.id}>{l.name} ({l.code})</option>)}
        {route && !lines.some(l=>l.id===route.lineId) && <option value={route.lineId}>{route.lineName}</option>}
      </select></label>
      <label>Service type<select value={serviceType} disabled={busy || !!route} onChange={e => setServiceType(e.target.value as ServiceType)}>
        {Object.entries(serviceLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Description <span className="font-normal text-slate-500">(optional)</span><textarea rows={2} value={description} disabled={busy} onChange={e=>setDescription(e.target.value)} /></label>
    </div>
    <fieldset className="schedule-fieldset">
      <legend>Service window (Yangon local time)</legend>
      <div className="line-form-fields">
        <label>Start time<input type="time" step="1" required disabled={busy} value={startsAt} onChange={e=>setStartsAt(e.target.value)}/></label>
        <label>End time<input type="time" step="1" required disabled={busy} value={endsAt} onChange={e=>setEndsAt(e.target.value)}/></label>
      </div>
      <p className="muted text-xs">An end time earlier than the start extends the service into the next day. Other routes may have overlapping service hours.</p>
      {startsAt&&endsAt&&!windowBounds&&<p className="form-error mt-2">Start and end times must be different.</p>}
      {windowBounds&&windowBounds[1]>=86400&&<p className="form-notice">Overnight service. The end time is on the following day.</p>}
    </fieldset>
    <fieldset className="schedule-fieldset">
      <legend>Ordered stops</legend>
      {ordered.map((id,index)=><div key={index} className="schedule-stop-row">
        <span className="schedule-stop-number">{index+1}</span>
        <label className="flex-1">Stop {index+1}
          <select required value={id} disabled={busy} onChange={e=>setOrdered(current=>current.map((value,i)=>i===index?e.target.value:value))}>
            <option value="">Select stop</option>
            {activeStops.map(stop=><option key={stop.id} value={stop.id}>{stop.name}</option>)}
            {id && !activeStops.some(stop=>stop.id===id) && <option value={id} disabled>{stops.find(stop=>stop.id===id)?.name ?? 'Unavailable stop'}</option>}
          </select>
        </label>
        <div className="schedule-stop-actions">
          <button type="button" className="secondary-button" aria-label={'Move stop '+(index+1)+' up'} disabled={busy||index===0} onClick={()=>move(index,-1)}>↑</button>
          <button type="button" className="secondary-button" aria-label={'Move stop '+(index+1)+' down'} disabled={busy||index===ordered.length-1} onClick={()=>move(index,1)}>↓</button>
          <button type="button" className="secondary-button" aria-label={'Remove stop '+(index+1)} disabled={busy||ordered.length<=2} onClick={()=>setOrdered(current=>current.filter((_,i)=>i!==index))}>Remove</button>
        </div>
      </div>)}
      <button type="button" className="secondary-button mt-3" disabled={busy||ordered.length>=500} onClick={()=>setOrdered(current=>[...current,''])}>Add stop</button>
    </fieldset>
    <RouteMap stops={selectedStops} />
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy||!valid}>{busy?'Saving…':route?'Save route version':'Create route'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
