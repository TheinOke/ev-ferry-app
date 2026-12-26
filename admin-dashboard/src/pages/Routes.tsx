/** Provides route management with line and stop reference data and route version details. */
import { createRoute, getRoute, listRoutes, retireRoute, updateRoute } from '../ApiRequests/internal/schedules';
import { RouteForm } from '../components/RouteForm';
import { RouteDetails } from '../components/RouteDetails';
import { useRecordManagement } from '../utility/useRecordManagement';
import { useRouteDirectory } from '../utility/scheduleDirectory';
import { serviceLabels, serviceWindowLabel } from '../utility/scheduleFormats';
import type { Route, ServiceType } from '../Models/Schedule';

const routeApi = {list:listRoutes,get:getRoute,create:createRoute,update:updateRoute,retire:retireRoute,label:(route:Route)=>route.name};
/** Displays route records and coordinates their management with the reference directory. */
export function Routes({ token }: {token:string}) {
  const state=useRecordManagement(token,routeApi);
  const {search,setSearch,query,setQuery,result,loading,listError,action,actionError,busy,notice,
    actionHeading,submitSearch,add,open,save,retire,cancelAction,refresh,pages}=state;
  const directory=useRouteDirectory(token);
  return <section aria-labelledby="routes-title">
    <div className="line-page-header"><h2 id="routes-title" className="dashboard-page-title">Routes</h2>
      <div className="flex flex-wrap gap-2"><a className="secondary-button" href="#/weekly-timetables">Weekly timetables</a>
      <button className="primary-button" disabled={busy} onClick={add}>Add route</button></div></div>
    {notice&&<p className="form-notice" role="status">{notice}</p>}
    {actionError&&!action&&<p className="form-error mt-4" role="alert">{actionError}</p>}
    {action&&<section className="workspace-panel" aria-labelledby="route-action-title">
      <h3 ref={actionHeading} tabIndex={-1} id="route-action-title" className="text-lg font-semibold">
        {action.kind==='create'?'New route':action.kind==='edit'?'Edit route':action.kind==='retire'?'Retire route':'Route details'}</h3>
      {actionError&&<p className="form-error mt-3" role="alert">{actionError}</p>}
      {(action.kind==='create'||action.kind==='edit')&&(directory.data?<RouteForm
        key={action.kind==='create'?'create':action.record.routeVersionId} route={action.kind==='edit'?action.record:undefined}
        lines={directory.data.lines} stops={directory.data.stops} busy={busy}
        onSave={(values,updates)=>void save(values,updates)} onCancel={cancelAction}/>
        :<div className="mt-4">{directory.error?<><p className="form-error" role="alert">{directory.error}</p>
          <button className="secondary-button mt-2" onClick={directory.refresh}>Try again</button></>:<p role="status" className="muted">Loading lines and stops…</p>}
          <button className="secondary-button mt-2" onClick={cancelAction}>Cancel</button></div>)}
      {action.kind==='view'&&<RouteDetails key={action.record.id} token={token} route={action.record} onClose={cancelAction} onChanged={refresh}/>}
      {action.kind==='retire'&&<><p className="muted">Retire {action.record.name}? Resolve active timetables, departures and rider assignments first.</p>
        {action.record.retirementLocked&&<p className="form-error mt-3">This route has active dependencies.</p>}
        <div className="mt-4 flex gap-2"><button className="line-danger-button" disabled={busy||action.record.retirementLocked} onClick={()=>void retire()}>Retire route</button>
          <button className="secondary-button" disabled={busy} onClick={cancelAction}>Cancel</button></div></>}
    </section>}
    <section className="workspace-panel line-list" aria-label="Route list" aria-busy={loading}>
      <form className="line-filters" onSubmit={submitSearch}>
        <label>Search routes<input type="search" value={search} placeholder="Route or line name" onChange={e=>setSearch(e.target.value)}/></label>
        <button className="secondary-button">Search</button>
        <label>Line<select value={query.lineId??''} onChange={e=>setQuery(q=>({...q,lineId:e.target.value||undefined,page:1}))}>
          <option value="">All lines</option>{directory.data?.lines.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
        </select></label>
        <label>Service<select value={query.serviceType??''} onChange={e=>setQuery(q=>({...q,serviceType:(e.target.value||undefined) as ServiceType|undefined,page:1}))}>
          <option value="">All services</option>{Object.entries(serviceLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Status<select value={query.status} onChange={e=>setQuery(q=>({...q,status:e.target.value as typeof q.status,page:1}))}>
          <option value="active">Active</option><option value="retired">Retired</option><option value="all">All</option>
        </select></label>
      </form>
      {loading?<p className="muted" role="status">Loading routes…</p>:listError?<><p className="form-error mt-3" role="alert">{listError}</p><button className="secondary-button mt-2" onClick={refresh}>Try again</button></>:result&&<>
        {!result.items.length?<p className="muted py-5">No routes match the current filters.</p>:<div className="line-table-wrap"><table className="line-table schedule-table">
          <thead><tr><th>Route</th><th>Line</th><th>Service</th><th>Stops</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{result.items.map(route=><tr key={route.id}><td className="font-semibold">{route.name}<span className="block text-xs font-normal text-slate-500">Version {route.version}</span></td>
            <td>{route.lineName}</td><td>{serviceLabels[route.serviceType]}<span className="block text-xs text-slate-500">{serviceWindowLabel(route)}</span></td><td>{route.stops.length}</td>
            <td><span className={route.status==='active'?'line-status-active':'line-status-retired'}>{route.status}</span>
              {route.status==='active'&&route.retirementLocked&&<span className="block text-xs text-slate-500 mt-1">In use</span>}</td>
            <td><div className="line-table-actions"><button disabled={busy} onClick={()=>void open('view',route.id)} aria-label={'View '+route.name}>View / versions</button>
              {route.status==='active'&&<><button disabled={busy} onClick={()=>void open('edit',route.id)} aria-label={'Edit '+route.name}>Edit</button>
              <button disabled={busy||route.retirementLocked} title={route.retirementLocked?'Resolve active dependencies first':undefined} onClick={()=>void open('retire',route.id)}>Retire</button></>}</div></td></tr>)}</tbody>
        </table></div>}
        <footer className="line-pagination"><span>{result.total} routes · Page {query.page} of {pages}</span><div className="flex gap-2">
          <button className="secondary-button" disabled={query.page===1} onClick={()=>setQuery(q=>({...q,page:q.page-1}))}>Previous</button>
          <button className="secondary-button" disabled={query.page>=pages} onClick={()=>setQuery(q=>({...q,page:q.page+1}))}>Next</button></div></footer>
      </>}
    </section>
  </section>;
}
