/** Manages dated departures, their assignments, publication, cancellation, and detail views. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { cancelDeparture, getDeparture, listDepartures, publishDeparture, reassignDeparture } from '../ApiRequests/internal/schedules';
import type { Bus } from '../Models/Bus';
import type { Driver } from '../Models/Driver';
import type { Departure, DepartureQuery, Route, Paginated } from '../Models/Schedule';
import { getAuthErrorMessage } from '../utility/accountAccess';
import { localDateTime, serviceWindowLabel } from '../utility/scheduleFormats';
import { AssetFields, availableBus, availableDriver } from './ScheduleAssetFields';

const pageSize=25;
const activeStatuses=['draft','published','running'];
type DepartureAction={kind:'view'|'reassign'|'cancel'|'publish';record:Departure};

/** Displays filtered departures and manages their detail, reassignment, publication, and cancellation actions. */
export function DeparturesPanel({token,routes,buses,drivers,timetable,clearTimetable,revision,onChanged,requestedDeparture}: {
  token:string;routes:Route[];buses:Bus[];drivers:Driver[];
  timetable:{id:string;name:string}|null;clearTimetable:()=>void;revision:number;onChanged:()=>void;
  requestedDeparture:{id:string;key:number}|null;
}) {
  const [query,setQuery]=useState<DepartureQuery>({search:'',status:'all',page:1,pageSize});
  const [search,setSearch]=useState('');
  const [result,setResult]=useState<Paginated<Departure>|null>(null);
  const [loading,setLoading]=useState(true);
  const [listError,setListError]=useState('');
  const [reload,setReload]=useState(0);
  const [action,setAction]=useState<DepartureAction|null>(null);
  const [actionError,setActionError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const actionPanel=useRef<HTMLElement>(null);
  /** Looks up the assigned bus display name and provides a fallback when unavailable. */
  const busName=(id:string|null)=>buses.find(b=>b.id===id)?.fleetNumber??(id?'Previously assigned bus':'—');
  /** Looks up the assigned driver display name and provides a fallback when unavailable. */
  const driverName=(id:string|null)=>drivers.find(d=>d.id===id)?.fullName??(id?'Previously assigned driver':'—');

  useEffect(()=>{
    setQuery(q=>({...q,routeId:undefined,page:1}));
  },[timetable?.id]);
  useEffect(()=>{
    const request=new AbortController();
    setLoading(true);setListError('');
    void listDepartures(token,{...query,timetableId:timetable?.id},request.signal).then(data=>{
      if(request.signal.aborted)return;
      const last=Math.max(1,Math.ceil(data.total/pageSize));
      if(query.page>last){setQuery(q=>({...q,page:last}));return;}
      setResult(data);setLoading(false);
    }).catch(reason=>{if(!request.signal.aborted){setListError(getAuthErrorMessage(reason));setLoading(false);}});
    return ()=>request.abort();
  },[token,query,timetable?.id,revision,reload]);
  useEffect(()=>{
    if(!requestedDeparture)return;
    let active=true;
    setBusy(true);setAction(null);setActionError('');setNotice('');
    void getDeparture(token,requestedDeparture.id).then(record=>{
      if(active)setAction({kind:'view',record});
    }).catch(reason=>{if(active)setActionError(getAuthErrorMessage(reason));}).finally(()=>{if(active)setBusy(false);});
    return ()=>{active=false;};
  },[token,requestedDeparture]);
  useEffect(()=>{
    if(action) actionPanel.current?.scrollIntoView({block:'nearest'});
  },[action]);
  /** Loads a departure and falls back to view mode when the requested action is invalid for its current status. */
  async function open(kind:DepartureAction['kind'],id:string){
    setBusy(true);setAction(null);setActionError('');setNotice('');
    try{
      const record=await getDeparture(token,id);
      const allowed=kind==='reassign'?activeStatuses.includes(record.status):kind==='cancel'?['draft','published'].includes(record.status):kind==='publish'?record.status==='draft':true;
      setAction({kind:allowed?kind:'view',record});
    }catch(reason){setActionError(getAuthErrorMessage(reason));}
    finally{setBusy(false);}
  }
  /** Runs a departure mutation, displays the updated record, and refreshes related listings. */
  async function perform(operation:()=>Promise<Departure>,message:string){
    setBusy(true);setActionError('');setNotice('');
    try{const updated=await operation();setAction({kind:'view',record:updated});setNotice(message);setReload(value=>value+1);onChanged();}
    catch(reason){setActionError(getAuthErrorMessage(reason));}
    finally{setBusy(false);}
  }
  const pages=Math.max(1,Math.ceil((result?.total??0)/pageSize));
  const validRange=!query.startDate||!query.endDate||query.startDate<=query.endDate;
  return <section className="workspace-panel" aria-labelledby="departures-title">
    <div className="line-page-header"><h3 id="departures-title" className="text-lg font-semibold">Dated departures</h3>
      <button className="secondary-button" onClick={()=>setReload(value=>value+1)}>Refresh</button></div>
    {timetable&&<div className="schedule-filter-pill">Timetable: {timetable.name}<button className="schedule-link" onClick={clearTimetable}>Clear filter</button></div>}
    {notice&&<p className="form-notice" role="status">{notice}</p>}
    {actionError&&!action&&<p className="form-error mt-3" role="alert">{actionError}</p>}
    {action&&<section ref={actionPanel} className="schedule-departure-action" aria-label="Departure action">
      <h4 className="font-semibold">{action.kind==='view'?'Departure details':action.kind==='reassign'?'Reassign bus and driver':action.kind==='publish'?'Publish departure':'Cancel departure'}</h4>
      <p className="muted mt-1">{action.record.routeName} · {action.record.serviceDate} · Version {action.record.routeVersion}</p>
      {actionError&&<p className="form-error mt-2" role="alert">{actionError}</p>}
      {action.kind==='view'&&<>
        <dl className="line-details"><div><dt>Status</dt><dd className="capitalize">{action.record.status}</dd></div>
          <div><dt>Service window (Yangon)</dt><dd>{serviceWindowLabel(action.record)}</dd></div>
          <div><dt>Scheduled start / end (Yangon)</dt><dd>{localDateTime(action.record.scheduledStartAt)} – {localDateTime(action.record.scheduledEndAt)}</dd></div>
          <div><dt>Bus</dt><dd>{busName(action.record.busId)}</dd></div><div><dt>Driver</dt><dd>{driverName(action.record.driverId)}</dd></div></dl>
        <ol className="schedule-stop-list">{action.record.stops.map(stop=><li key={stop.id}><span className="schedule-stop-number">{stop.position}</span><span className="flex-1">{stop.name}</span><span>{localDateTime(stop.scheduledAt)}</span></li>)}</ol>
        <div className="flex gap-2 mt-3">
          {activeStatuses.includes(action.record.status)&&<button className="secondary-button" disabled={busy} onClick={()=>setAction({...action,kind:'reassign'})}>Reassign</button>}
          <button className="secondary-button" disabled={busy} onClick={()=>setAction(null)}>Close</button>
        </div></>}
      {action.kind==='reassign'&&<ReassignForm key={action.record.id} record={action.record} buses={buses} drivers={drivers} busy={busy}
        onSave={(busId,driverId)=>void perform(()=>reassignDeparture(token,action.record.id,{busId,driverId}),'Departure assignment updated.')}
        onCancel={()=>setAction(null)}/>}
      {action.kind==='cancel'&&<><p className="muted mt-3">Cancel this departure and release its assignments? Existing history will be preserved.</p>
        <div className="flex gap-2 mt-3"><button className="line-danger-button" disabled={busy} onClick={()=>void perform(()=>cancelDeparture(token,action.record.id),'Departure cancelled.')}>Cancel departure</button>
          <button className="secondary-button" disabled={busy} onClick={()=>setAction(null)}>Keep departure</button></div></>}
      {action.kind==='publish'&&<PublishForm record={action.record} buses={buses} busy={busy}
        onSave={regularSeats=>void perform(()=>publishDeparture(token,action.record.id,{regularSeats}),'Departure published.')} onCancel={()=>setAction(null)}/>}
    </section>}
    <form className="line-filters mt-4" onSubmit={e=>{e.preventDefault();setQuery(q=>({...q,search:search.trim(),page:1}));}}>
      <label>Search departures<input type="search" placeholder="Route name" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <button className="secondary-button">Search</button>
      <label>Route<select value={query.routeId??''} onChange={e=>setQuery(q=>({...q,routeId:e.target.value||undefined,page:1}))}><option value="">All routes</option>
        {routes.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      <label>Status<select value={query.status} onChange={e=>setQuery(q=>({...q,status:e.target.value as DepartureQuery['status'],page:1}))}>
        {['all','draft','published','running','completed','cancelled'].map(value=><option key={value} value={value}>{value[0].toUpperCase()+value.slice(1)}</option>)}</select></label>
      <label>From<input type="date" value={query.startDate??''} max={query.endDate} onChange={e=>setQuery(q=>({...q,startDate:e.target.value||undefined,page:1}))}/></label>
      <label>To<input type="date" value={query.endDate??''} min={query.startDate} onChange={e=>setQuery(q=>({...q,endDate:e.target.value||undefined,page:1}))}/></label>
    </form>
    {!validRange&&<p className="form-error mt-3">The end date must be on or after the start date.</p>}
    {loading?<p role="status" className="muted mt-4">Loading departures…</p>:listError?<p className="form-error mt-3" role="alert">{listError}</p>:result&&<>
      {!result.items.length?<p className="muted py-5">No dated departures match the current filters.</p>:<div className="line-table-wrap"><table className="line-table schedule-table">
        <thead><tr><th>Departure</th><th>Bus / driver</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{result.items.map(record=><tr key={record.id}><td className="font-semibold">{record.routeName}<span className="block text-xs font-normal text-slate-600">{localDateTime(record.scheduledStartAt)} · V{record.routeVersion}</span></td>
          <td>{busName(record.busId)}<span className="block text-xs text-slate-500">{driverName(record.driverId)}</span></td>
          <td><span className="schedule-state">{record.status}</span></td><td><div className="line-table-actions">
            <button disabled={busy} onClick={()=>void open('view',record.id)}>View</button>
            {activeStatuses.includes(record.status)&&<button disabled={busy} onClick={()=>void open('reassign',record.id)}>Reassign</button>}
            {record.status==='draft'&&<button disabled={busy} onClick={()=>void open('publish',record.id)}>Publish</button>}
            {['draft','published'].includes(record.status)&&<button disabled={busy} onClick={()=>void open('cancel',record.id)}>Cancel</button>}
          </div></td></tr>)}</tbody></table></div>}
      <footer className="line-pagination"><span>{result.total} departures · Page {query.page} of {pages}</span>
        <div className="flex gap-2"><button className="secondary-button" disabled={query.page===1} onClick={()=>setQuery(q=>({...q,page:q.page-1}))}>Previous</button>
          <button className="secondary-button" disabled={query.page>=pages} onClick={()=>setQuery(q=>({...q,page:q.page+1}))}>Next</button></div></footer>
    </>}
  </section>;
}

/** Collects a changed bus and driver assignment from eligible resources. */
function ReassignForm({record,buses,drivers,busy,onSave,onCancel}:{
  record:Departure;buses:Bus[];drivers:Driver[];busy:boolean;onSave:(bus:string,driver:string)=>void;onCancel:()=>void;
}){
  const [busId,setBusId]=useState(record.busId??'');
  const [driverId,setDriverId]=useState(record.driverId??'');
  const valid=buses.some(b=>b.id===busId&&availableBus(b))&&drivers.some(d=>d.id===driverId&&availableDriver(d))
    &&(busId!==record.busId||driverId!==record.driverId);
  return <form className="line-form" onSubmit={e=>{e.preventDefault();if(valid&&!busy)onSave(busId,driverId);}}>
    <p className="muted">Change this departure only. Available assignments and scheduling conflicts will be checked.</p>
    <div className="line-form-fields"><AssetFields buses={buses} drivers={drivers} busId={busId} driverId={driverId} setBus={setBusId} setDriver={setDriverId} disabled={busy}/></div>
    <div className="flex gap-2"><button className="primary-button" disabled={busy||!valid}>{busy?'Saving…':'Save assignment'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}
/** Collects regular seat allocation within the assigned bus capacity before publication. */
function PublishForm({record,buses,busy,onSave,onCancel}:{
  record:Departure;buses:Bus[];busy:boolean;onSave:(seats:number)=>void;onCancel:()=>void;
}){
  const [seats,setSeats]=useState('0');
  const capacity=buses.find(b=>b.id===record.busId)?.seatCapacity??0;
  const value=Number(seats),valid=seats!==''&&Number.isInteger(value)&&value>=0&&value<=capacity;
  return <form className="line-form" onSubmit={e=>{e.preventDefault();if(valid&&!busy)onSave(value);}}>
    <p className="muted">Publish this draft. Seat allocation will be checked against the currently assigned bus.</p>
    <div className="line-form-fields"><label>Regular seats<input type="number" min="0" max={capacity} required value={seats} disabled={busy} onChange={e=>setSeats(e.target.value)}/></label></div>
    <div className="flex gap-2"><button className="primary-button" disabled={busy||!valid}>Publish departure</button><button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}
