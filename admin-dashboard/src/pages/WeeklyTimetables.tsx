/** Coordinates weekly timetable management, departure generation, and dated departure browsing. */
import { useRef, useState } from 'react';
import { createTimetable, getTimetable, listTimetables, retireTimetable, updateTimetable } from '../ApiRequests/internal/schedules';
import { WeeklyTimetableForm } from '../components/WeeklyTimetableForm';
import { TimetableDetails } from '../components/TimetableDetails';
import { GenerateDeparturesForm } from '../components/GenerateDeparturesForm';
import { DeparturesPanel } from '../components/DeparturesPanel';
import type { WeeklyTimetable } from '../Models/Schedule';
import { useRecordManagement } from '../utility/useRecordManagement';
import { useTimetableDirectory } from '../utility/scheduleDirectory';
import { serviceWindowBounds, serviceWindowLabel, weekdayText } from '../utility/scheduleFormats';

const timetableApi={list:listTimetables,get:getTimetable,create:createTimetable,update:updateTimetable,retire:retireTimetable,
  label:(t:WeeklyTimetable)=>t.routeName+' timetable'};

/** Displays timetable management and coordinates the associated dated departures panel. */
export function WeeklyTimetables({ token }: {token:string}) {
  const {search,setSearch,query,setQuery,result,loading,listError,action,actionError,busy,notice,
    actionHeading,submitSearch,add,open,save,retire,cancelAction,refresh,pages}=useRecordManagement(token,timetableApi);
  const directory=useTimetableDirectory(token);
  const [timetable,setTimetable]=useState<{id:string;name:string}|null>(null);
  const [departureRevision,setDepartureRevision]=useState(0);
  const departuresSection=useRef<HTMLDivElement>(null);
  const [requestedDeparture,setRequestedDeparture]=useState<{id:string;key:number}|null>(null);
  /** Looks up the assigned bus display name and provides a fallback when unavailable. */
  const busName=(id:string)=>directory.data?.buses.find(bus=>bus.id===id)?.fleetNumber??'Previously assigned bus';
  /** Looks up the assigned driver display name and provides a fallback when unavailable. */
  const driverName=(id:string)=>directory.data?.drivers.find(driver=>driver.id===id)?.fullName??'Previously assigned driver';
  /** Filters the departures panel to the selected weekly timetable. */
  function selectDepartures(record:WeeklyTimetable) {
    setTimetable({id:record.id,name:record.routeName+' · '+weekdayText(record.weekdays)});
    setDepartureRevision(value=>value+1);
  }
  /** Selects the timetable's departures and refreshes the timetable records after generation. */
  function generated(record:WeeklyTimetable) {selectDepartures(record);refresh();}
  return <section aria-labelledby="weekly-title">
    <div className="line-page-header"><h2 id="weekly-title" className="dashboard-page-title">Weekly timetables</h2>
      <div className="flex flex-wrap gap-2"><a className="secondary-button" href="#/routes">Routes</a>
        <button className="primary-button" disabled={busy} onClick={add}>Add timetable</button></div></div>
    {notice&&<p className="form-notice" role="status">{notice}</p>}
    {directory.error&&<div className="form-error mt-4" role="alert">{directory.error}<button className="secondary-button ml-2" onClick={directory.refresh}>Retry directory</button></div>}
    {actionError&&!action&&<p className="form-error mt-4" role="alert">{actionError}</p>}
    {action&&<section className="workspace-panel" aria-labelledby="weekly-action">
      <h3 ref={actionHeading} tabIndex={-1} id="weekly-action" className="text-lg font-semibold">
        {action.kind==='create'?'New timetable':action.kind==='edit'?'Edit timetable':action.kind==='retire'?'Retire timetable':action.kind==='custom'?'Generate departures':'Timetable details'}</h3>
      {actionError&&<p className="form-error mt-3" role="alert">{actionError}</p>}
      {(action.kind==='create'||action.kind==='edit')&&(directory.data?<WeeklyTimetableForm token={token}
        key={action.kind==='create'?'create':action.record.id} timetable={action.kind==='edit'?action.record:undefined}
        routes={directory.data.routes} buses={directory.data.buses} drivers={directory.data.drivers} busy={busy}
        onSave={(values,updates)=>void save(values,updates)} onCancel={cancelAction}/>
        :<div className="mt-3"><p role="status" className="muted">{directory.error?'Directory unavailable. Retry above.':'Loading routes, buses and drivers…'}</p>
          <button className="secondary-button mt-2" onClick={cancelAction}>Cancel</button></div>)}
      {action.kind==='view'&&<TimetableDetails token={token} key={action.record.id} timetable={action.record}
        buses={directory.data?.buses??[]} drivers={directory.data?.drivers??[]} onClose={cancelAction}/>}
      {action.kind==='custom'&&<GenerateDeparturesForm key={action.record.id} token={token} timetable={action.record}
        onGenerated={()=>generated(action.record)} onClose={cancelAction}
        onViewDeparture={id=>setRequestedDeparture(current=>({id,key:(current?.key??0)+1}))}/>}
      {action.kind==='retire'&&<><p className="muted">Retire the {action.record.routeName} timetable? Resolve all active departures first. History is preserved.</p>
        {action.record.retirementLocked&&<p className="form-error mt-3">This timetable has active departures.</p>}
        <div className="mt-4 flex gap-2"><button className="line-danger-button" disabled={busy||action.record.retirementLocked} onClick={()=>void retire()}>Retire timetable</button>
          <button className="secondary-button" disabled={busy} onClick={cancelAction}>Cancel</button></div></>}
    </section>}
    <section className="workspace-panel line-list" aria-label="Weekly timetable list" aria-busy={loading}>
      <form className="line-filters" onSubmit={submitSearch}>
        <label>Search timetables<input type="search" value={search} placeholder="Route name" onChange={e=>setSearch(e.target.value)}/></label>
        <button className="secondary-button">Search</button>
        <label>Route<select value={query.routeId??''} onChange={e=>setQuery(q=>({...q,routeId:e.target.value||undefined,page:1}))}><option value="">All routes</option>
          {directory.data?.routes.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label>Status<select value={query.status} onChange={e=>setQuery(q=>({...q,status:e.target.value as typeof q.status,page:1}))}>
          <option value="active">Active</option><option value="retired">Retired</option><option value="all">All</option>
        </select></label>
      </form>
      {loading?<p className="muted" role="status">Loading timetables…</p>:listError?<><p className="form-error mt-3" role="alert">{listError}</p><button className="secondary-button mt-2" onClick={refresh}>Try again</button></>:result&&<>
        {!result.items.length?<p className="muted py-5">No weekly timetables match the current filters.</p>:<div className="line-table-wrap"><table className="line-table schedule-table">
          <thead><tr><th>Route</th><th>Operating days / times</th><th>Default assets</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{result.items.map(record=><tr key={record.id}>
            <td className="font-semibold">{record.routeName}<span className="block text-xs font-normal text-slate-500">Version {record.routeVersion} · {serviceWindowLabel(record)}</span>
              {record.status==='active'&&record.needsReview&&<span className="schedule-review">Review new version</span>}</td>
            <td>{weekdayText(record.weekdays)}<span className="block text-xs text-slate-500">{record.stopTimes[0]?.scheduledTime??'—'} – {record.stopTimes.at(-1)?.scheduledTime??'—'}</span></td>
            <td>{busName(record.busId)}<span className="block text-xs text-slate-500">{driverName(record.driverId)}</span></td>
            <td><span className={record.status==='active'?'line-status-active':'line-status-retired'}>{record.status}</span>
              {record.status==='active'&&record.retirementLocked&&<span className="block text-xs text-slate-500 mt-1">Active trips</span>}</td>
            <td><div className="line-table-actions">
              <button disabled={busy} onClick={()=>void open('view',record.id)}>View</button>
              {record.status==='active'&&<><button disabled={busy} onClick={()=>void open('edit',record.id)}>Edit</button>
              <button disabled={busy||!serviceWindowBounds(record)} title={!serviceWindowBounds(record)?'Configure the route service window and review the timetable first':undefined} onClick={()=>void open('custom',record.id)}>Generate</button>
              <button disabled={busy||record.retirementLocked} title={record.retirementLocked?'Resolve active departures first':undefined} onClick={()=>void open('retire',record.id)}>Retire</button></>}
              <button disabled={busy} onClick={()=>{selectDepartures(record);departuresSection.current?.scrollIntoView({block:'start',behavior:'smooth'});}}>Departures</button>
            </div></td>
          </tr>)}</tbody></table></div>}
        <footer className="line-pagination"><span>{result.total} timetables · Page {query.page} of {pages}</span><div className="flex gap-2">
          <button className="secondary-button" disabled={query.page===1} onClick={()=>setQuery(q=>({...q,page:q.page-1}))}>Previous</button>
          <button className="secondary-button" disabled={query.page>=pages} onClick={()=>setQuery(q=>({...q,page:q.page+1}))}>Next</button></div></footer>
      </>}
    </section>
    {directory.data&&<div ref={departuresSection}><DeparturesPanel token={token} routes={directory.data.routes} buses={directory.data.buses} drivers={directory.data.drivers}
      timetable={timetable} clearTimetable={()=>setTimetable(null)} revision={departureRevision} onChanged={refresh} requestedDeparture={requestedDeparture}/></div>}
  </section>;
}
