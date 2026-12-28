import {useEffect,useState,type FormEvent} from 'react';
import {listManagedCompanies} from '../ApiRequests/internal/companies';
import {cancelAssignment,createAssignment,endAssignment,getAssignmentDirectory,getAssignmentHistory,getAssignmentMember,getAssignmentOptions,getCompatibleDepartures,previewAssignmentChange,replaceAssignment} from '../ApiRequests/internal/ferryAssignments';
import type {Company} from '../Models/Company';
import type {CompanyRosterMember} from '../Models/CompanyRoster';
import type {AssignmentDeparture,AssignmentDirectory,AssignmentEvent,AssignmentInput,AssignmentMember,AssignmentPreview,AssignmentStop,AssignmentWindow,CommuteKind,FerryAssignment,PlannedAssignmentDeparture} from '../Models/FerryAssignment';

type RosterCompany=Company&{retired?:boolean};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yangon',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const nextDay=(date:string)=>new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const title=(value:string)=>value.split('_').map(word=>word[0].toUpperCase()+word.slice(1)).join(' ');
const errorText=(error:unknown)=>error instanceof Error?error.message:'Ferry assignments are temporarily unavailable';
const time=(value:string|null)=>value?.slice(0,5)??'—';
const localTime=(value:string)=>new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Yangon'}).format(new Date(value));
const dateTime=(value:string)=>new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Yangon'}).format(new Date(value));
const path=(company:string,date:string,membership?:string,kind?:CommuteKind)=>'#/assignments'+(membership?'/member/'+membership:'')+'?'+new URLSearchParams({company,serviceDate:date,...(kind?{kind}:{})});
const effective=(a:FerryAssignment,date:string)=>!a.cancelledAt&&a.startsOn<=date&&(!a.lastServiceDay||a.lastServiceDay>=date);
const editable=(a:FerryAssignment)=>['active','upcoming'].includes(a.assignmentStatus);
const distinct=(stops:AssignmentStop[])=>stops.filter((stop,index,all)=>!stop.retired&&all.findIndex(item=>item.stopId===stop.stopId&&!item.retired)===index);
function AssignmentBadge({value}:{value:string}){return <span className={value==='active'||value==='linked'?'line-status-active':'user-status-inactive'}>{title(value)}</span>;}
function AssignmentSummary({assignment}:{assignment:FerryAssignment}){
  return <div className="space-y-1"><p className="font-semibold">{assignment.lineName} · {time(assignment.windowStartsAt)}–{time(assignment.windowEndsAt)}</p>
    <p>{assignment.pickupName} → {assignment.dropoffName}</p>
    {assignment.serviceReviewRequired&&<p className="schedule-review">Service review required</p>}</div>;
}
function AssignmentDirectoryPage({token,company,date}:{token:string;company:RosterCompany;date:string}){
  const [search,setSearch]=useState(''),[query,setQuery]=useState({search:'',assignmentStatus:'',onboardingStatus:'',lineId:'',page:1});
  const [data,setData]=useState<AssignmentDirectory>(),[loading,setLoading]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const [lines,setLines]=useState<{id:string;name:string}[]>([]);
  const refresh=()=>setRevision(n=>n+1);
  useEffect(()=>{
    let active=true;setLoading(true);setError('');
    const params=new URLSearchParams({serviceDate:date,page:String(query.page),pageSize:'25'});
    for(const key of ['search','assignmentStatus','onboardingStatus','lineId'] as const)if(query[key])params.set(key,query[key]);
    getAssignmentDirectory(token,company.id,params).then(result=>{if(active)setData(result);}).catch(e=>{if(active){setData(undefined);setError(errorText(e));}})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[token,company.id,date,query,revision]);
  useEffect(()=>{let active=true;Promise.all([getAssignmentOptions(token,company.id,'morning'),getAssignmentOptions(token,company.id,'evening')]).then(results=>{
    if(active)setLines([...new Map(results.flatMap(r=>r.items).map(w=>[w.lineId,{id:w.lineId,name:w.lineName}])).values()]);
  }).catch(()=>{if(active)setLines([]);});return()=>{active=false;};},[token,company.id]);
  useEffect(()=>{window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
  return <section><div className="line-page-header"><h2 className="dashboard-page-title">Ferry Assignments</h2>
    <label className="flex items-center gap-2">Service date <input className="rounded border border-slate-300 p-2" type="date" value={date} onChange={e=>{if(e.target.value)location.hash=path(company.id,e.target.value);}}/></label></div>
    {company.retired&&<p className="muted">Retired company · historical assignments</p>}
    {data&&<div className="grid gap-3 sm:grid-cols-3 mt-3">{[['Morning assigned',data.summary.morning],['Evening assigned',data.summary.evening],['Missing commute assignment',data.summary.missing]].map(([label,count])=><div className="workspace-panel" key={label}><p className="muted">{label}</p><p className="text-xl font-semibold">{count}</p></div>)}</div>}
    <section className="workspace-panel line-list mt-3" aria-label="Ferry assignment directory">
      <form className="line-filters" onSubmit={e=>{e.preventDefault();setQuery(q=>({...q,search:search.trim(),page:1}));}}>
        <label>Search employees<input type="search" placeholder="Name or phone" value={search} onChange={e=>setSearch(e.target.value)}/></label><button className="secondary-button">Search</button>
        <label>Line<select value={query.lineId} onChange={e=>setQuery(q=>({...q,lineId:e.target.value,page:1}))}><option value="">All</option>{lines.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label>Assignment status<select value={query.assignmentStatus} onChange={e=>setQuery(q=>({...q,assignmentStatus:e.target.value,page:1}))}><option value="">All</option>
          {['assigned','morning_unassigned','evening_unassigned','unassigned'].map(s=><option key={s} value={s}>{title(s)}</option>)}</select></label>
        <label>Onboarding<select value={query.onboardingStatus} onChange={e=>setQuery(q=>({...q,onboardingStatus:e.target.value,page:1}))}><option value="">All</option>
          {['pending_verification','linked','account_unavailable'].map(s=><option key={s} value={s}>{title(s)}</option>)}</select></label>
        <button type="button" className="secondary-button" onClick={()=>{setSearch('');setQuery({search:'',assignmentStatus:'',onboardingStatus:'',lineId:'',page:1});}}>Clear</button>
      </form>
      {loading?<p className="muted" role="status">Loading assignments…</p>:error?<><p role="alert" className="form-error">{error}</p><button className="secondary-button" onClick={refresh}>Try again</button></>:data&&<>
        {data.items.length?<div className="line-table-wrap"><table className="line-table"><thead><tr><th>Employee</th><th>Onboarding</th><th>Morning assignment</th><th>Evening assignment</th></tr></thead>
          <tbody>{data.items.map(row=><tr key={row.membershipId}><td><a className="dashboard-return" href={path(company.id,date,row.membershipId)}>{row.employeeName}</a><p className="muted">{row.phone}</p></td>
            <td><AssignmentBadge value={row.onboardingStatus}/></td>{(['morning','evening'] as const).map(kind=><td key={kind}>
              {row[kind]?<><AssignmentSummary assignment={row[kind]}/><a className="dashboard-return" href={path(company.id,date,row.membershipId)}>View</a></>
              :<><p className="muted">Unassigned</p>{!company.retired&&date>=today()&&<a className="dashboard-return" aria-label={'Assign '+kind+' for '+row.employeeName} href={path(company.id,date,row.membershipId,kind)}>Assign</a>}</>}
            </td>)}</tr>)}</tbody></table></div>:<p className="muted py-5">No employees match the selected date and filters.</p>}
        <footer className="line-pagination"><span>{data.total} employees · Page {data.page} of {Math.max(1,Math.ceil(data.total/data.pageSize))}</span>
          <div className="flex gap-2"><button className="secondary-button" disabled={query.page<=1} onClick={()=>setQuery(q=>({...q,page:q.page-1}))}>Previous</button>
          <button className="secondary-button" disabled={query.page*data.pageSize>=data.total} onClick={()=>setQuery(q=>({...q,page:q.page+1}))}>Next</button></div></footer>
      </>}
    </section>
  </section>;
}
function AssignmentForm({token,company,member,kind,selectedDate,old,busy,onSubmit,onCancel}:{token:string;company:string;member:CompanyRosterMember;kind:CommuteKind;selectedDate:string;old?:FerryAssignment;busy:boolean;onSubmit:(input:AssignmentInput,reason:string)=>void;onCancel:()=>void}){
  const [options,setOptions]=useState<AssignmentWindow[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [line,setLine]=useState(old?.lineId??''),[window,setWindow]=useState(old?.serviceWindowId??''),[version,setVersion]=useState('');
  const [pickup,setPickup]=useState(old?.pickupStopId??''),[dropoff,setDropoff]=useState(old?.dropoffStopId??'');
  const [starts,setStarts]=useState([today(),selectedDate,member.startsOn,old?.startsOn??''].sort().at(-1)!);
  const [last,setLast]=useState(old?.lastServiceDay??member.lastServiceDay??''),[openEnded,setOpenEnded]=useState(!old?.lastServiceDay&&!member.lastServiceDay);
  const [reason,setReason]=useState(''),[preview,setPreview]=useState<AssignmentPreview>(),[previewBusy,setPreviewBusy]=useState(false);
  const [departures,setDepartures]=useState<AssignmentDeparture[]>([]),[planned,setPlanned]=useState<PlannedAssignmentDeparture[]>([]),[departureError,setDepartureError]=useState('');
  useEffect(()=>{let active=true;getAssignmentOptions(token,company,kind).then(result=>{
    if(active){setOptions(result.items);if(old){const w=result.items.find(item=>item.serviceWindowId===old.serviceWindowId);setVersion(w?.versions.find(v=>v.stops.some(s=>s.stopId===old.pickupStopId)&&v.stops.some(s=>s.stopId===old.dropoffStopId))?.id??w?.versions[0]?.id??'');}}
  }).catch(e=>{if(active)setError(errorText(e));}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[token,company,kind,old]);
  const selected=options.find(w=>w.serviceWindowId===window),route=selected?.versions.find(v=>v.id===version);
  const pickupOptions=distinct(route?.stops??[]);
  const dropoffOptions=distinct((route?.stops??[]).filter(stop=>stop.stopId!==pickup&&(route?.stops??[]).some(a=>a.stopId===pickup&&!a.retired&&a.position<stop.position)));
  const compatible=selected?.versions.filter(v=>v.stops.some(a=>a.stopId===pickup&&!a.retired&&v.stops.some(b=>b.stopId===dropoff&&!b.retired&&b.position>a.position)))??[];
  useEffect(()=>{let active=true;setDepartures([]);setPlanned([]);setDepartureError('');if(!window||!pickup||!dropoff||!starts)return;
    getCompatibleDepartures(token,company,window,pickup,dropoff,starts).then(r=>{if(active){setDepartures(r.items);setPlanned(r.planned);}}).catch(e=>{if(active)setDepartureError(errorText(e));});
    return()=>{active=false;};},[token,company,window,pickup,dropoff,starts]);
  const valid=!!window&&!!pickup&&!!dropoff&&compatible.length>0&&starts>=today()&&starts>=member.startsOn&&(!member.lastServiceDay||starts<=member.lastServiceDay)
    &&(openEnded||last>=starts)&&(!member.lastServiceDay||openEnded||last<=member.lastServiceDay)&&(!old||reason.trim()&&preview&&!preview.hasHistoricalUse);
  async function loadPreview(){if(!old)return;setPreviewBusy(true);setError('');setPreview(undefined);
    try{setPreview(await previewAssignmentChange(token,company,old.assignmentId,starts));}catch(e){setError(errorText(e));}finally{setPreviewBusy(false);}}
  function selectLine(value:string){setLine(value);setWindow('');setVersion('');setPickup('');setDropoff('');setPreview(undefined);}
  function selectWindow(value:string){setWindow(value);setVersion(options.find(w=>w.serviceWindowId===value)?.versions[0]?.id??'');setPickup('');setDropoff('');setPreview(undefined);}
  return <section className="workspace-panel mt-3"><h3>{old?'Replace':'Assign'} {kind} ferry</h3>
    {loading?<p className="muted">Loading service windows…</p>:<form className="line-form" onSubmit={e=>{e.preventDefault();if(valid)onSubmit({serviceWindowId:window,pickupStopId:pickup,dropoffStopId:dropoff,startsOn:starts,lastServiceDay:openEnded?null:last},reason);}}>
      <p>Employee: {member.employeeName}</p>
      {error&&<p className="form-error" role="alert">{error}</p>}
      <div className="line-form-fields">
        <label>Line<select required value={line} onChange={e=>selectLine(e.target.value)}><option value="">Select line</option>{[...new Map(options.map(w=>[w.lineId,w])).values()].map(w=><option key={w.lineId} value={w.lineId}>{w.lineName} ({w.lineCode})</option>)}</select></label>
        <label>Service window<select required value={window} onChange={e=>selectWindow(e.target.value)}><option value="">Select window</option>{options.filter(w=>w.lineId===line).map(w=><option key={w.serviceWindowId} value={w.serviceWindowId}>{title(w.kind)} · {time(w.startsAt)}–{time(w.endsAt)} · {w.versions[0]?.name??w.lineName}</option>)}</select></label>
        <label>Route preview<select value={version} onChange={e=>{setVersion(e.target.value);setPickup('');setDropoff('');setPreview(undefined);}}><option value="">Select route version</option>{selected?.versions.map(v=><option key={v.id} value={v.id}>Version {v.version} · {v.name}</option>)}</select></label>
        <div/>
        <label>Pickup stop<select required value={pickup} onChange={e=>{setPickup(e.target.value);setDropoff('');setPreview(undefined);}}><option value="">Select pickup</option>{pickupOptions.map(s=><option key={s.stopId} value={s.stopId}>{s.name}</option>)}</select></label>
        <label>Drop-off stop<select required value={dropoff} onChange={e=>{setDropoff(e.target.value);setPreview(undefined);}}><option value="">Select drop-off</option>{dropoffOptions.map(s=><option key={s.stopId} value={s.stopId}>{s.name}</option>)}</select></label>
        <label>{old?'Effective on':'Starts on'}<input type="date" required min={[today(),member.startsOn].sort().at(-1)} max={member.lastServiceDay??undefined} value={starts} onChange={e=>{setStarts(e.target.value);setPreview(undefined);}}/></label>
        <div><label>Last service day<input type="date" min={starts} max={member.lastServiceDay??undefined} required={!openEnded} disabled={openEnded} value={last} onChange={e=>{setLast(e.target.value);setPreview(undefined);}}/></label>
          <label className="roster-end-date-check"><input type="checkbox" checked={openEnded} disabled={!!member.lastServiceDay} onChange={e=>{setOpenEnded(e.target.checked);setPreview(undefined);}}/> <span>No specified end date</span></label></div>
      </div>
      {route&&<p className="muted">{route.stops.map(s=>s.name).join(' → ')}</p>}
      {pickup&&dropoff&&<div className="rounded-lg bg-slate-50 p-3"><p>Compatible versions: {compatible.map(v=>v.version).join(', ')||'None'}</p>
        {departureError?<p className="form-error">{departureError}</p>:<p className="muted">{departures.length?'Compatible pickup times: '+departures.map(d=>localTime(d.pickupAt)).join(', '):'No compatible published departures found for the selected date.'}</p>}
        {planned.length>0&&<p className="muted">Planned pickup times (not published): {planned.map(d=>localTime(d.pickupAt)).join(', ')}</p>}
        <p className="muted">Ferry boarding is subject to available commute capacity.</p></div>}
      {old&&<><label>Reason<textarea required value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <button type="button" className="secondary-button w-fit" disabled={previewBusy||!starts} onClick={()=>void loadPreview()}>Preview replacement</button>
        {preview&&<p className={preview.hasHistoricalUse?'form-error':'muted'}>{preview.hasHistoricalUse?'A ride already used this assignment on or after the selected date. Choose a later date.':preview.otherPeriods.length?'Other scheduled periods exist; overlapping date ranges will be rejected.':'No historical ride or other scheduled period found.'}</p>}</>}
      <div className="flex gap-2"><button className="primary-button" disabled={!valid||busy||previewBusy}>{old?'Confirm replacement':'Assign'}</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button></div>
    </form>}
  </section>;
}
type Action={kind:'create';commute:CommuteKind}|{kind:'replace'|'end'|'cancel';assignment:FerryAssignment};
function AssignmentMemberPage({token,company,date,membership,initialKind}:{token:string;company:RosterCompany;date:string;membership:string;initialKind?:CommuteKind}){
  const [data,setData]=useState<AssignmentMember>(),[loading,setLoading]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const [action,setAction]=useState<Action|undefined>(initialKind?{kind:'create',commute:initialKind}:undefined),[busy,setBusy]=useState(false),[actionError,setActionError]=useState(''),[notice,setNotice]=useState('');
  const [reason,setReason]=useState(''),[lastDay,setLastDay]=useState(today()),[immediate,setImmediate]=useState(false),[preview,setPreview]=useState<AssignmentPreview>();
  const [events,setEvents]=useState<AssignmentEvent[]>(),[historyTitle,setHistoryTitle]=useState('');
  const firstIneligible=immediate?today():lastDay?nextDay(lastDay):'';
  const refresh=()=>setRevision(n=>n+1);
  useEffect(()=>{let active=true;setLoading(true);setError('');getAssignmentMember(token,company.id,membership).then(value=>{if(active)setData(value);}).catch(e=>{if(active){setError(errorText(e));setData(undefined);}}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[token,company.id,membership,revision]);
  useEffect(()=>{window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
  function open(next:Action){setAction(next);setReason('');setLastDay(today());setImmediate(false);setPreview(undefined);setActionError('');setNotice('');}
  async function perform(operation:()=>Promise<unknown>,message:string){
    setBusy(true);setActionError('');try{await operation();setAction(undefined);setNotice(message);refresh();}catch(e){setActionError(errorText(e));}finally{setBusy(false);}
  }
  async function loadPreview(id:string){setBusy(true);setActionError('');setPreview(undefined);try{setPreview(await previewAssignmentChange(token,company.id,id,firstIneligible));}catch(e){setActionError(errorText(e));}finally{setBusy(false);}}
  async function showHistory(a:FerryAssignment){setActionError('');try{setEvents(await getAssignmentHistory(token,company.id,a.assignmentId));setHistoryTitle(title(a.kind)+' · '+a.lineName);}catch(e){setActionError(errorText(e));}}
  function submitEnd(e:FormEvent){e.preventDefault();if(action?.kind==='end'&&preview&&!preview.hasHistoricalUse)void perform(()=>endAssignment(token,company.id,action.assignment.assignmentId,firstIneligible,reason),'Assignment end saved.');
    if(action?.kind==='cancel')void perform(()=>cancelAssignment(token,company.id,action.assignment.assignmentId,reason),'Assignment cancelled.');}
  const allowed=data&&!data.member.companyRetired&&['active','upcoming'].includes(data.member.enrollmentStatus)&&data.member.onboardingStatus!=='account_unavailable';
  return <section><a className="dashboard-return" href={path(company.id,date)}>← Assignments</a>
    {loading&&<p className="muted" role="status">Loading employee assignments…</p>}
    {error&&<><p className="form-error" role="alert">{error}</p><button className="secondary-button" onClick={refresh}>Try again</button></>}
    {data&&!error&&<><div className="line-page-header"><h2 className="dashboard-page-title">{data.member.employeeName}</h2><AssignmentBadge value={data.member.onboardingStatus}/></div>
      <p className="muted">{data.member.companyName} · Service date {date}</p>
      {notice&&<p role="status" className="form-notice">{notice}</p>}
      {actionError&&<p className="form-error" role="alert">{actionError}</p>}
      <div className="grid gap-3 sm:grid-cols-2 mt-3">{(['morning','evening'] as const).map(kind=>{
        const selected=data.assignments.find(a=>a.kind===kind&&effective(a,date));
        return <section className="workspace-panel" key={kind}><div className="line-page-header"><h3>{title(kind)} service</h3>{selected&&<AssignmentBadge value={selected.assignmentStatus}/>}</div>
          {selected?<><AssignmentSummary assignment={selected}/><p className="muted">Effective: {selected.startsOn} – {selected.lastServiceDay??'Open-ended'}</p><div className="flex flex-wrap gap-2 mt-3">
            {allowed&&editable(selected)&&<><button className="secondary-button" onClick={()=>open({kind:'replace',assignment:selected})}>Replace {kind}</button><button className="line-danger-button" onClick={()=>open({kind:'end',assignment:selected})}>End {kind}</button></>}
            <button className="secondary-button" onClick={()=>void showHistory(selected)}>History</button></div></>:<><p className="muted">Unassigned on this date.</p>{allowed&&<button className="primary-button mt-3" onClick={()=>open({kind:'create',commute:kind})}>Assign {kind}</button>}</>}
        </section>;
      })}</div>
      {allowed&&action&&(action.kind==='create'||action.kind==='replace')&&<AssignmentForm key={action.kind==='create'?action.commute:action.assignment.assignmentId} token={token} company={company.id} member={data.member}
        kind={action.kind==='create'?action.commute:action.assignment.kind} old={action.kind==='replace'?action.assignment:undefined} selectedDate={date} busy={busy}
        onSubmit={(input,why)=>{if(action.kind==='create')void perform(()=>createAssignment(token,company.id,membership,input),'Ferry assignment created.');
          else void perform(()=>replaceAssignment(token,company.id,action.assignment.assignmentId,input,why),'Ferry assignment replaced.');}} onCancel={()=>setAction(undefined)}/>}
      {allowed&&action&&(action.kind==='end'||action.kind==='cancel')&&<section className="workspace-panel mt-3"><h3>{action.kind==='end'?'End assignment':'Cancel unused assignment'}</h3>
        <form className="line-form" onSubmit={submitEnd}>
          {action.kind==='end'&&<><label>End option<select value={immediate?'immediate':'scheduled'} onChange={e=>{setImmediate(e.target.value==='immediate');setPreview(undefined);}}><option value="scheduled">Select last eligible service day</option><option value="immediate">End immediately</option></select></label>
            {!immediate&&<label>Last eligible service day<input type="date" min={today()} required value={lastDay} onChange={e=>{setLastDay(e.target.value);setPreview(undefined);}}/></label>}
            <p>First ineligible service date: {firstIneligible}</p><button type="button" className="secondary-button w-fit" disabled={busy||!firstIneligible} onClick={()=>void loadPreview(action.assignment.assignmentId)}>Preview end</button>
            {preview&&<p className={preview.hasHistoricalUse?'form-error':'muted'}>{preview.hasHistoricalUse?'A ride already used this assignment on or after the selected date.':'No historical ride conflict.'}</p>}</>}
          <label>Reason<textarea required value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <div className="flex gap-2"><button className="primary-button" disabled={busy||!reason.trim()||(action.kind==='end'&&(!preview||preview.hasHistoricalUse))}>{action.kind==='end'?'Confirm end':'Confirm cancellation'}</button>
          <button type="button" className="secondary-button" onClick={()=>setAction(undefined)}>Cancel</button></div>
        </form></section>}
      <section className="workspace-panel mt-3"><h3>Assignment history</h3>{data.assignments.length?<div className="line-table-wrap"><table className="line-table"><thead><tr><th>Period</th><th>Commute</th><th>Stops</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {data.assignments.map(a=><tr key={a.assignmentId}><td>{a.startsOn} – {a.lastServiceDay??'Open-ended'}</td><td>{a.lineName} · {title(a.kind)}</td><td>{a.pickupName} → {a.dropoffName}</td><td><AssignmentBadge value={a.assignmentStatus}/></td>
        <td><div className="flex flex-wrap gap-2"><button className="secondary-button" onClick={()=>void showHistory(a)}>View history</button>{allowed&&editable(a)&&<><button className="secondary-button" onClick={()=>open({kind:'replace',assignment:a})}>Replace</button>
          <button className="secondary-button" onClick={()=>open({kind:'end',assignment:a})}>End</button>{a.startsOn>=today()&&<button className="secondary-button" onClick={()=>open({kind:'cancel',assignment:a})}>Cancel unused</button>}</>}</div></td></tr>)}
        </tbody></table></div>:<p className="muted">No assignments recorded.</p>}</section>
      {events&&<section className="workspace-panel mt-3"><div className="line-page-header"><h3>{historyTitle} changes</h3><button className="secondary-button" onClick={()=>setEvents(undefined)}>Close history</button></div>
        {events.length?<div className="line-table-wrap"><table className="line-table"><thead><tr><th>Time (Yangon)</th><th>Event</th><th>Actor</th><th>Reason</th><th>Dates</th></tr></thead><tbody>{events.map(e=><tr key={e.id}><td>{dateTime(e.occurredAt)}</td><td>{title(e.eventType)}</td><td>{e.actorName}</td><td>{e.reason??'—'}</td><td>{e.previousEffective??''}{e.previousEffective&&e.newEffective?' → ':''}{e.newEffective??''}</td></tr>)}</tbody></table></div>:<p className="muted">No recorded events.</p>}</section>}
    </>}
  </section>;
}
export function FerryAssignments({token,companyId,membershipId,companies,root,directoryError,serviceDate,initialKind}:{token:string;companyId?:string;membershipId?:string;companies:Company[]|null;root:boolean;directoryError:string;serviceDate?:string;initialKind?:CommuteKind}){
  const [managed,setManaged]=useState<RosterCompany[]|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const date=serviceDate&&/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)?serviceDate:today();
  useEffect(()=>{
    if(!root)return;let active=true;
    async function load(){try{const all:RosterCompany[]=[];let page=1,total=0;do{const result=await listManagedCompanies(token,{status:'all',page,pageSize:100});total=result.total;if(!result.items.length)break;all.push(...result.items.map(c=>({id:c.id,name:c.name,retired:c.status==='retired'})));page++;}while(all.length<total&&active);
      if(active){setManaged(all);setError('');}}catch(e){if(active)setError(errorText(e));}}
    void load();return()=>{active=false;};
  },[token,root,revision]);
  const options=root?managed:companies;
  const selected=options?.find(c=>c.id===companyId);
  return <><section className="workspace-panel mb-3"><label>Company<select value={companyId??''} onChange={e=>{location.hash=e.target.value?path(e.target.value,date):'/assignments';}}>
    <option value="">Select company</option>{options?.map(c=><option key={c.id} value={c.id}>{c.name}{'retired' in c&&c.retired?' (retired)':''}</option>)}</select></label>
    {(error||directoryError)&&<><p className="form-error">{error||directoryError}</p>{root&&<button className="secondary-button" onClick={()=>setRevision(n=>n+1)}>Try again</button>}</>}
    {!options&&!error&&!directoryError&&<p className="muted">Loading companies…</p>}
    {options&&companyId&&!selected&&<p className="form-error">This company is outside your available scope.</p>}
  </section>{selected?(membershipId?<AssignmentMemberPage key={selected.id+membershipId+date+initialKind} token={token} company={selected} date={date} membership={membershipId} initialKind={initialKind}/>:<AssignmentDirectoryPage key={selected.id+date} token={token} company={selected} date={date}/>):<p className="muted">Select a company to view ferry assignments.</p>}</>;
}
