import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getAuditEvent,getAuditResources,listAuditEvents } from '../ApiRequests/internal/audit';
import type { AuditEvent,AuditEventListResponse,AuditOperation,ListAuditEventsQuery } from '../Models/AuditEvent';
import { getAuthErrorMessage } from '../utility/accountAccess';
const pageSize=25;
const initialQuery:ListAuditEventsQuery={page:1,pageSize};
const timeFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Yangon',dateStyle:'medium',timeStyle:'medium'});
function resourceLabel(resource:string) {
  return resource.replace(/_/g,' ').replace(/^./,letter=>letter.toUpperCase());
}
export function AuditLog({token}:{token:string}) {
  const [draft,setDraft]=useState<ListAuditEventsQuery>(initialQuery);
  const [query,setQuery]=useState<ListAuditEventsQuery>(initialQuery);
  const [result,setResult]=useState<AuditEventListResponse|null>(null);
  const [resources,setResources]=useState<string[]>([]);
  const [resourceError,setResourceError]=useState('');
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [filterError,setFilterError]=useState('');
  const [revision,setRevision]=useState(0);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [detail,setDetail]=useState<AuditEvent|null>(null);
  const [detailError,setDetailError]=useState('');
  const detailHeading=useRef<HTMLHeadingElement>(null);

  useEffect(()=>{
    const controller=new AbortController();
    setResourceError('');
    void getAuditResources(token,controller.signal).then(data=>{
      if(!controller.signal.aborted)setResources(data.resources);
    }).catch(error=>{if(!controller.signal.aborted)setResourceError(getAuthErrorMessage(error));});
    return ()=>controller.abort();
  },[token,revision]);

  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError('');
    void listAuditEvents(token,query,controller.signal).then(data=>{
      if(controller.signal.aborted)return;
      const lastPage=Math.max(1,Math.ceil(data.total/data.pageSize));
      if(data.page>lastPage){setQuery(current=>({...current,page:lastPage}));return;}
      setResult(data);setLoading(false);
    }).catch(error=>{
      if(!controller.signal.aborted){setError(getAuthErrorMessage(error));setLoading(false);}
    });
    return ()=>controller.abort();
  },[token,query,revision]);

  useEffect(()=>{
    if(!selectedId)return;
    const controller=new AbortController();
    setDetail(null);setDetailError('');
    void getAuditEvent(token,selectedId,controller.signal).then(event=>{
      if(!controller.signal.aborted)setDetail(event);
    }).catch(error=>{if(!controller.signal.aborted)setDetailError(getAuthErrorMessage(error));});
    return ()=>controller.abort();
  },[token,selectedId,revision]);

  useEffect(()=>{if(selectedId)detailHeading.current?.focus();},[selectedId]);

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(draft.from&&draft.to&&draft.from>draft.to){setFilterError('From date must be on or before To date.');return;}
    setFilterError('');setSelectedId(null);setQuery({...draft,search:draft.search?.trim(),page:1});
  }
  function clear() {
    setDraft(initialQuery);setQuery({...initialQuery});setFilterError('');setSelectedId(null);
  }
  function filterActor(id:string){
    const next={...query,actorId:id,page:1};
    setDraft(next);setQuery(next);setSelectedId(null);
  }
  const pages=Math.max(1,Math.ceil((result?.total??0)/pageSize));
  return <section aria-labelledby="audit-title">
    <div className="line-page-header"><h2 id="audit-title" className="dashboard-page-title">Audit Log</h2>
      <button className="secondary-button" onClick={()=>setRevision(v=>v+1)}>Refresh</button></div>
    {selectedId&&<section className="workspace-panel" aria-labelledby="audit-detail-title">
      <h3 ref={detailHeading} tabIndex={-1} id="audit-detail-title" className="text-lg font-semibold">Audit event details</h3>
      {detailError?<p role="alert" className="form-error mt-3">{detailError}</p>:!detail?<p role="status" className="muted mt-3">Loading event…</p>:<>
        <dl className="line-details">
          <div><dt>Event ID</dt><dd>{detail.id}</dd></div>
          <div><dt>Occurred at (Yangon)</dt><dd>{timeFormat.format(new Date(detail.occurredAt))}</dd></div>
          <div><dt>Actor</dt><dd>{detail.actorName??'Unknown account'}</dd></div>
          <div><dt>Actor account ID</dt><dd>{detail.actorAccountId}</dd></div>
          <div><dt>Resource</dt><dd>{resourceLabel(detail.resource)} ({detail.resource})</dd></div>
          <div><dt>Operation</dt><dd>{detail.operation}</dd></div>
          <div><dt>Record ID</dt><dd>{detail.recordId}</dd></div>
        </dl>
        <button className="secondary-button mr-2" onClick={()=>filterActor(detail.actorAccountId)}>Filter by actor</button>
      </>}
      <button className="secondary-button" onClick={()=>setSelectedId(null)}>Close</button>
    </section>}
    <section className="workspace-panel line-list" aria-label="Audit events" aria-busy={loading}>
      <form onSubmit={submit} className="line-filters">
        <label htmlFor="audit-search">Search events<input id="audit-search" type="search" placeholder="Actor name, actor ID or record ID"
          value={draft.search??''} onChange={e=>setDraft(v=>({...v,search:e.target.value}))}/></label>
        <label htmlFor="audit-resource">Resource<select id="audit-resource" value={draft.resource??''}
          onChange={e=>setDraft(v=>({...v,resource:e.target.value||undefined}))}>
          <option value="">All</option>{resources.map(resource=><option key={resource} value={resource}>{resourceLabel(resource)}</option>)}
          {draft.resource&&!resources.includes(draft.resource)&&<option value={draft.resource}>{resourceLabel(draft.resource)}</option>}
        </select></label>
        <label htmlFor="audit-operation">Operation<select id="audit-operation" value={draft.operation??''}
          onChange={e=>setDraft(v=>({...v,operation:(e.target.value||undefined) as AuditOperation|undefined}))}>
          <option value="">All</option><option>INSERT</option><option>UPDATE</option><option>DELETE</option></select></label>
        <label htmlFor="audit-from">From date<input id="audit-from" type="date" value={draft.from??''}
          onChange={e=>setDraft(v=>({...v,from:e.target.value||undefined}))}/></label>
        <label htmlFor="audit-to">To date<input id="audit-to" type="date" value={draft.to??''}
          onChange={e=>setDraft(v=>({...v,to:e.target.value||undefined}))}/></label>
        {draft.actorId&&<label>Actor ID<input value={draft.actorId} onChange={e=>setDraft(v=>({...v,actorId:e.target.value||undefined}))}/></label>}
        <button className="primary-button">Search</button><button type="button" className="secondary-button" onClick={clear}>Clear</button>
      </form>
      <p className="muted mt-3">Dates and times are displayed in Asia/Yangon.</p>
      {filterError&&<p role="alert" className="form-error mt-3">{filterError}</p>}
      {resourceError&&<p role="alert" className="form-error mt-3">{resourceError} <button onClick={()=>setRevision(v=>v+1)} className="underline">Retry filters</button></p>}
      {loading?<p role="status" className="muted mt-4">Loading audit events…</p>:error?<div className="mt-4">
        <p className="form-error" role="alert">{error}</p><button className="secondary-button mt-3" onClick={()=>setRevision(v=>v+1)}>Try again</button>
      </div>:result&&<>
        {result.items.length===0?<p className="muted py-5">No audit events match the current filters.</p>:<div className="line-table-wrap">
          <table className="line-table audit-table"><thead><tr><th scope="col">Time (Yangon)</th><th scope="col">Actor</th>
            <th scope="col">Resource</th><th scope="col">Operation</th><th scope="col">Record ID</th><th scope="col">Actions</th></tr></thead>
            <tbody>{result.items.map(event=><tr key={event.id}>
              <td>{timeFormat.format(new Date(event.occurredAt))}</td><td>{event.actorName??event.actorAccountId}</td>
              <td>{resourceLabel(event.resource)}</td><td>{event.operation}</td>
              <td className="line-table-description" title={event.recordId}>{event.recordId.length>16?event.recordId.slice(0,12)+'…':event.recordId}</td>
              <td><div className="line-table-actions"><button aria-label={`View audit event ${event.id}`} onClick={()=>{
                if(selectedId===event.id){detailHeading.current?.focus();return;}
                setDetail(null);setDetailError('');setSelectedId(event.id);
              }}>View</button></div></td>
            </tr>)}</tbody></table></div>}
        <footer className="line-pagination"><span>{result.total} {result.total===1?'event':'events'} · Page {result.page} of {pages}</span>
          <div className="flex gap-2"><button className="secondary-button" disabled={result.page===1} onClick={()=>setQuery(v=>({...v,page:result.page-1}))}>Previous</button>
          <button className="secondary-button" disabled={result.page>=pages} onClick={()=>setQuery(v=>({...v,page:result.page+1}))}>Next</button></div></footer>
      </>}
    </section>
  </section>;
}
