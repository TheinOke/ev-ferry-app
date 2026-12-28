import { useEffect,useState,type FormEvent } from 'react';
import { listManagedCompanies } from '../ApiRequests/internal/companies';
import { cancelEnrollment,correctPendingPhone,editEmployee,endEnrollment,getCompanyRoster,getEmployeeChallenge,getRosterHistory,getRosterMember,initiateEmployeePhoneChange,previewEnrollmentEnd,registerEmployee,resendEmployeeChallenge } from '../ApiRequests/internal/companyRoster';
import type { Company } from '../Models/Company';
import type { CompanyRosterList,CompanyRosterMember,RosterEndPreview,RosterEvent,RosterMemberInput } from '../Models/CompanyRoster';
import type { RiderChallenge } from '../Models/Rider';
import { RosterBatchImport } from '../components/RosterBatchImport';

type RosterCompany=Company&{retired?:boolean};
const errorText=(error:unknown)=>error instanceof Error?error.message:'The roster is temporarily unavailable';
const title=(status:string)=>status.split('_').map(word=>word[0].toUpperCase()+word.slice(1)).join(' ');
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yangon',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const nextDay=(date:string)=>new Date(Date.parse(date+'T00:00:00Z')+86_400_000).toISOString().slice(0,10);
const dateTime=(value:string|null)=>value?new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Yangon'}).format(new Date(value)):'—';
const path=(company:string,id?:string)=>'#/rider-roster'+(id?'/'+id:'')+'?company='+encodeURIComponent(company);
const validPhone=(phone:string)=>/^\+[1-9][0-9]{7,14}$/.test(phone);
const current=(member:CompanyRosterMember)=>!member.companyRetired&&['active','upcoming'].includes(member.enrollmentStatus);

function StateBadge({value}:{value:string}) {
  return <span className={['active','linked'].includes(value)?'line-status-active':'user-status-inactive'}>{title(value)}</span>;
}
function MemberForm({initial,register,busy,onSubmit,onCancel}:{initial?:CompanyRosterMember;register:boolean;busy:boolean;onSubmit:(input:RosterMemberInput,phone:string)=>void;onCancel:()=>void}) {
  const [employeeName,setEmployeeName]=useState(initial?.employeeName??'');
  const [phone,setPhone]=useState('');
  const [startsOn,setStartsOn]=useState(initial?.startsOn??today());
  const [lastServiceDay,setLastServiceDay]=useState(initial?.lastServiceDay??'');
  const [openEnded,setOpenEnded]=useState(!initial?.lastServiceDay);
  const valid=employeeName.trim()&&startsOn&&(openEnded||lastServiceDay>=startsOn)&&(!register||validPhone(phone));
  return <form className="line-form" onSubmit={e=>{e.preventDefault();if(valid)onSubmit({employeeName:employeeName.trim(),startsOn,lastServiceDay:openEnded?null:lastServiceDay},phone);}}>
    <div className="line-form-fields">
      <label>Employee name<input required value={employeeName} onChange={e=>setEmployeeName(e.target.value)}/></label>
      {register&&<label>Phone number<input required type="tel" placeholder="+959123456789" value={phone} onChange={e=>setPhone(e.target.value)}/></label>}
      <label>Start date<input required type="date" value={startsOn} min={register?today():undefined} onChange={e=>setStartsOn(e.target.value)}/></label>
      <div>
        <label>Last service day<input type="date" min={startsOn} required={!openEnded} disabled={openEnded} value={lastServiceDay} onChange={e=>setLastServiceDay(e.target.value)}/></label>
        <label className="roster-end-date-check"><input type="checkbox" checked={openEnded} onChange={e=>setOpenEnded(e.target.checked)}/> <span>No specified end date</span></label>
      </div>
    </div>
    {register&&<p className="muted">The employee verifies this phone in the rider app.</p>}
    {!register&&<p className="muted">Use End enrollment to shorten an existing service period.</p>}
    <div className="flex gap-2"><button className="primary-button" disabled={busy||!valid}>{register?'Register':'Save employee'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}

function RosterDirectory({token,company}:{token:string;company:RosterCompany}) {
  const [search,setSearch]=useState('');
  const [query,setQuery]=useState({search:'',enrollmentStatus:'',onboardingStatus:'',effectiveOn:'',page:1});
  const [result,setResult]=useState<CompanyRosterList>();
  const [loading,setLoading]=useState(true),[error,setError]=useState('');
  const [registering,setRegistering]=useState(false),[busy,setBusy]=useState(false),[actionError,setActionError]=useState('');
  const [importing,setImporting]=useState(false);
  const [notice,setNotice]=useState(''),[revision,setRevision]=useState(0);
  const refresh=()=>setRevision(n=>n+1);
  useEffect(()=>{
    let active=true;setLoading(true);setError('');
    const params=new URLSearchParams({page:String(query.page),pageSize:'25'});
    for(const key of ['search','enrollmentStatus','onboardingStatus','effectiveOn'] as const)if(query[key])params.set(key,query[key]);
    getCompanyRoster(token,company.id,params).then(value=>{if(active)setResult(value);}).catch(e=>{if(active){setResult(undefined);setError(errorText(e));}})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[token,company.id,query,revision]);
  useEffect(()=>{window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
  async function register(input:RosterMemberInput,phone:string){
    setBusy(true);setActionError('');
    try{await registerEmployee(token,company.id,{...input,phone});setRegistering(false);setNotice('Employee registered. Awaiting rider verification.');refresh();}
    catch(e){setActionError(errorText(e));}finally{setBusy(false);}
  }
  return <section>
    <div className="line-page-header"><h2 className="dashboard-page-title">Rider Roster</h2>
      {!company.retired&&<div className="flex flex-wrap gap-2">
        <button className="secondary-button" disabled={importing||busy} onClick={()=>{setRegistering(false);setImporting(true);setNotice('');}}>Import Excel</button>
        <button className="primary-button" disabled={importing||busy} onClick={()=>{setRegistering(true);setActionError('');setNotice('');}}>Register employee</button>
      </div>}</div>
    {notice&&<p className="form-notice" role="status">{notice}</p>}
    {company.retired&&<p className="muted">Retired company · historical roster</p>}
    {result&&<div className="grid grid-cols-2 gap-3 sm:grid-cols-4 mt-3">{[
      ['Active',result.summary.active],['Pending verification',result.summary.pending],['Upcoming',result.summary.upcoming],['Ended',result.summary.ended]
    ].map(([label,count])=><div className="workspace-panel" key={label}><p className="muted">{label}</p><p className="text-xl font-semibold">{count}</p></div>)}</div>}
    {registering&&<section className="workspace-panel mt-3"><h3>Register employee</h3><p>Company: {company.name}</p>
      {actionError&&<p className="form-error" role="alert">{actionError}</p>}
      <MemberForm register busy={busy} onSubmit={(input,phone)=>void register(input,phone)} onCancel={()=>setRegistering(false)}/></section>}
    {importing&&<RosterBatchImport token={token} companyId={company.id} companyName={company.name} today={today()} onRegistered={refresh} onClose={()=>setImporting(false)}/>}
    <section className="workspace-panel line-list mt-3" aria-label="Company rider roster">
      <form className="line-filters" onSubmit={e=>{e.preventDefault();setQuery(q=>({...q,search:search.trim(),page:1}));}}>
        <label>Search employees<input type="search" placeholder="Name or phone" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <button className="secondary-button">Search</button>
        <label>Enrollment<select value={query.enrollmentStatus} onChange={e=>setQuery(q=>({...q,enrollmentStatus:e.target.value,page:1}))}><option value="">All</option>
          {['active','upcoming','ended','cancelled'].map(v=><option key={v} value={v}>{title(v)}</option>)}</select></label>
        <label>Onboarding<select value={query.onboardingStatus} onChange={e=>setQuery(q=>({...q,onboardingStatus:e.target.value,page:1}))}><option value="">All</option>
          {['pending_verification','linked','account_unavailable'].map(v=><option key={v} value={v}>{title(v)}</option>)}</select></label>
        <label>Effective on<input type="date" value={query.effectiveOn} onChange={e=>setQuery(q=>({...q,effectiveOn:e.target.value,page:1}))}/></label>
        <button type="button" className="secondary-button" onClick={()=>{setSearch('');setQuery({search:'',enrollmentStatus:'',onboardingStatus:'',effectiveOn:'',page:1});}}>Clear</button>
      </form>
      {loading?<p className="muted" role="status">Loading roster…</p>:error?<><p role="alert" className="form-error">{error}</p><button className="secondary-button" onClick={refresh}>Try again</button></>:result&&<>
        {result.items.length?<div className="line-table-wrap"><table className="line-table"><thead><tr><th>Employee</th><th>Phone</th><th>Enrollment</th><th>Onboarding</th><th>Starts</th><th>Last service day</th><th>Actions</th></tr></thead>
          <tbody>{result.items.map(m=><tr key={m.membershipId}><td>{m.employeeName}</td><td>{m.phone}</td><td><StateBadge value={m.enrollmentStatus}/></td><td><StateBadge value={m.onboardingStatus}/></td>
            <td>{m.startsOn}</td><td>{m.lastServiceDay??'Open-ended'}</td><td><a className="dashboard-return" aria-label={'View '+m.employeeName} href={path(company.id,m.membershipId)}>View</a></td></tr>)}</tbody></table></div>
          :<p className="muted py-5">No employees match the current filters.</p>}
        <footer className="line-pagination"><span>{result.total} enrollments · Page {result.page} of {Math.max(1,Math.ceil(result.total/result.pageSize))}</span>
          <div className="flex gap-2"><button className="secondary-button" disabled={query.page<=1} onClick={()=>setQuery(q=>({...q,page:q.page-1}))}>Previous</button>
          <button className="secondary-button" disabled={query.page*result.pageSize>=result.total} onClick={()=>setQuery(q=>({...q,page:q.page+1}))}>Next</button></div></footer>
      </>}
    </section>
  </section>;
}

type Action='edit'|'pendingPhone'|'verifiedPhone'|'end'|'cancel';
function EnrollmentDetail({token,company,id}:{token:string;company:RosterCompany;id:string}) {
  const [member,setMember]=useState<CompanyRosterMember>(),[history,setHistory]=useState<RosterEvent[]>([]);
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  const [action,setAction]=useState<Action>(),[busy,setBusy]=useState(false),[actionError,setActionError]=useState(''),[notice,setNotice]=useState('');
  const [reason,setReason]=useState(''),[phone,setPhone]=useState(''),[immediate,setImmediate]=useState(false),[lastDay,setLastDay]=useState(today());
  const [preview,setPreview]=useState<RosterEndPreview>(),[challenge,setChallenge]=useState<RiderChallenge>();
  const firstIneligible=immediate?today():lastDay?nextDay(lastDay):'';
  const refresh=()=>setRevision(n=>n+1);
  useEffect(()=>{
    let active=true;setLoading(true);setError('');
    Promise.all([getRosterMember(token,company.id,id),getRosterHistory(token,company.id,id)]).then(([m,events])=>{if(active){setMember(m);setHistory(events);}})
      .catch(e=>{if(active){setMember(undefined);setHistory([]);setError(errorText(e));}}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[token,company.id,id,revision]);
  useEffect(()=>{window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
  function open(next:Action){setAction(next);setReason('');setPhone('');setImmediate(false);setLastDay(today());setPreview(undefined);setActionError('');setNotice('');}
  async function perform(operation:()=>Promise<unknown>,success:string){
    setBusy(true);setActionError('');
    try{await operation();setAction(undefined);setNotice(success);refresh();}catch(e){setActionError(errorText(e));}finally{setBusy(false);}
  }
  async function loadPreview(){setBusy(true);setActionError('');setPreview(undefined);
    try{setPreview(await previewEnrollmentEnd(token,company.id,id,firstIneligible));}catch(e){setActionError(errorText(e));}finally{setBusy(false);}}
  async function submit(e:FormEvent){
    e.preventDefault();
    if(action==='pendingPhone')await perform(()=>correctPendingPhone(token,company.id,id,phone,reason),'Registration phone corrected.');
    if(action==='verifiedPhone')await perform(async()=>setChallenge(await initiateEmployeePhoneChange(token,company.id,id,phone)),'Phone verification requested.');
    if(action==='cancel')await perform(()=>cancelEnrollment(token,company.id,id,reason),'Registration cancelled.');
    if(action==='end'&&preview&&!preview.bookings.length&&!preview.offers.length)await perform(()=>endEnrollment(token,company.id,id,firstIneligible,reason),'Enrollment end saved.');
  }
  async function refreshChallenge(resend=false){
    if(!challenge)return;
    setBusy(true);setActionError('');
    try{const next=await (resend?resendEmployeeChallenge(token,company.id,challenge.id):getEmployeeChallenge(token,company.id,challenge.id));setChallenge(next);if(next.status==='completed')refresh();}
    catch(e){setActionError(errorText(e));}finally{setBusy(false);}
  }
  return <section><a className="dashboard-return" href={path(company.id)}>← Rider Roster</a>
    {loading&&<p className="muted" role="status">Loading enrollment…</p>}
    {error&&<><p className="form-error" role="alert">{error}</p><button className="secondary-button" onClick={refresh}>Try again</button></>}
    {member&&!error&&<>
      <div className="line-page-header"><h2 className="dashboard-page-title">{member.employeeName}</h2><div className="flex gap-2"><StateBadge value={member.enrollmentStatus}/><StateBadge value={member.onboardingStatus}/></div></div>
      {notice&&<p role="status" className="form-notice">{notice}</p>}
      <section className="workspace-panel"><h3>Enrollment</h3><dl className="grid gap-3 sm:grid-cols-2">
        <div><dt>Company</dt><dd>{member.companyName}</dd></div><div><dt>Phone</dt><dd>{member.phone}</dd></div>
        <div><dt>Starts</dt><dd>{member.startsOn}</dd></div><div><dt>Last service day</dt><dd>{member.lastServiceDay??'Open-ended'}</dd></div>
        <div><dt>Registered (Yangon)</dt><dd>{dateTime(member.registeredAt)}</dd></div><div><dt>Linked (Yangon)</dt><dd>{dateTime(member.linkedAt)}</dd></div>
        <div><dt>Off-peak eligibility</dt><dd>{member.offPeakApproved?'Approved':'Not approved'}</dd></div>
      </dl>
      {current(member)&&<div className="flex flex-wrap gap-2 mt-3"><button className="secondary-button" onClick={()=>open('edit')}>Edit employee</button>
        <button className="secondary-button" onClick={()=>open(member.riderId?'verifiedPhone':'pendingPhone')}>{member.riderId?'Request verified change':'Correct registered phone'}</button>
        <button className="line-danger-button" onClick={()=>open('end')}>End enrollment</button>
        {(!member.riderId||member.enrollmentStatus==='upcoming')&&<button className="secondary-button" onClick={()=>open('cancel')}>Cancel registration</button>}</div>}
      {member.onboardingStatus==='pending_verification'&&current(member)&&<p className="muted mt-3">The employee verifies this phone in the rider app before company service is available.</p>}
      </section>
      {actionError&&<p className="form-error mt-3" role="alert">{actionError}</p>}
      {challenge&&<section className="workspace-panel mt-3"><h3>Verification {challenge.status}</h3><p>Request ID: <span className="break-all">{challenge.id}</span></p><p>Expires (Yangon): {dateTime(challenge.expiresAt)}</p>
        <p className="muted">The employee verifies the new phone through the rider app.</p><div className="flex gap-2 mt-2"><button className="secondary-button" disabled={busy} onClick={()=>void refreshChallenge()}>Refresh status</button>
          {['pending','expired'].includes(challenge.status)&&<button className="secondary-button" disabled={busy} onClick={()=>void refreshChallenge(true)}>Resend OTP</button>}</div></section>}
      {action==='edit'&&<section className="workspace-panel mt-3"><h3>Edit employee</h3><MemberForm initial={member} register={false} busy={busy}
        onSubmit={input=>void perform(()=>editEmployee(token,company.id,id,input),'Employee updated.')} onCancel={()=>setAction(undefined)}/></section>}
      {action&&action!=='edit'&&<section className="workspace-panel mt-3"><h3>{action==='end'?'End enrollment':action==='cancel'?'Cancel registration':action==='pendingPhone'?'Correct registered phone':'Request verified phone change'}</h3>
        <form className="line-form" onSubmit={submit}>
          {(action==='pendingPhone'||action==='verifiedPhone')&&<label>New phone number<input type="tel" required value={phone} onChange={e=>setPhone(e.target.value)}/></label>}
          {action==='end'&&<><label>End option<select value={immediate?'immediate':'scheduled'} onChange={e=>{setImmediate(e.target.value==='immediate');setPreview(undefined);}}><option value="scheduled">Select last eligible service day</option><option value="immediate">End immediately</option></select></label>
            {!immediate&&<label>Last eligible service day<input type="date" required min={today()} value={lastDay} onChange={e=>{setLastDay(e.target.value);setPreview(undefined);}}/></label>}
            <p>First ineligible service date: {firstIneligible}</p><button type="button" className="secondary-button" disabled={busy||!firstIneligible} onClick={()=>void loadPreview()}>Preview affected services</button>
            {preview&&<div className="workspace-panel"><p>{preview.assignments} ferry assignments will be shortened or cancelled.</p>
              <p>{preview.bookings.length} conflicting sponsored bookings · {preview.offers.length} replacement offers</p>
              {(preview.bookings.length>0||preview.offers.length>0)&&<><p className="form-error">Dispatch must resolve the affected services before ending enrollment.</p>
                <ul>{preview.bookings.map(b=><li key={b.id}>Booking {b.id} · {b.serviceDate}</li>)}{preview.offers.map(o=><li key={o.id}>Offer {o.id} · {o.serviceDate}</li>)}</ul></>}
            </div>}</>}
          {action!=='verifiedPhone'&&<label>Reason<textarea required value={reason} onChange={e=>setReason(e.target.value)}/></label>}
          <div className="flex gap-2"><button className="primary-button" disabled={busy||(action!=='verifiedPhone'&&!reason.trim())||((action==='pendingPhone'||action==='verifiedPhone')&&!validPhone(phone))||(action==='end'&&(!preview||preview.bookings.length>0||preview.offers.length>0))}>
            {action==='verifiedPhone'?'Send verification':action==='pendingPhone'?'Correct phone':action==='cancel'?'Confirm cancellation':'Confirm end'}</button><button type="button" className="secondary-button" disabled={busy} onClick={()=>setAction(undefined)}>Cancel</button></div>
        </form></section>}
      <section className="workspace-panel mt-3"><h3>Enrollment history</h3>{history.length?<div className="line-table-wrap"><table className="line-table"><thead><tr><th>Time (Yangon)</th><th>Event</th><th>Actor</th><th>Reason</th><th>Dates</th></tr></thead>
        <tbody>{history.map(e=><tr key={e.id}><td>{dateTime(e.occurredAt)}</td><td>{title(e.eventType)}</td><td>{e.actorName}</td><td>{e.reason??'—'}</td><td>{e.previousEffective??''}{e.previousEffective&&e.newEffective?' → ':''}{e.newEffective??''}</td></tr>)}</tbody></table></div>:<p className="muted">No recorded enrollment events.</p>}</section>
      <section className="workspace-panel mt-3"><h3>Ferry service</h3>
        <a className="dashboard-return" href={'#/assignments/member/'+member.membershipId+'?company='+encodeURIComponent(company.id)}>View ferry assignments</a>
        <p className="muted">Off-Peak Approvals and Ride History will be available in their respective modules.</p>
      </section>
    </>}
  </section>;
}

export function CompanyRiderRoster({token,companyId,membershipId,companies,root,directoryError}:{token:string;companyId?:string;membershipId?:string;companies:Company[]|null;root:boolean;directoryError:string}) {
  const [managed,setManaged]=useState<RosterCompany[]|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!root)return;
    let active=true;
    async function load(){
      try{
        const all:RosterCompany[]=[];let page=1,total=0;
        do{const result=await listManagedCompanies(token,{status:'all',page,pageSize:100});total=result.total;all.push(...result.items.map(c=>({id:c.id,name:c.name,retired:c.status==='retired'})));page++;}while(all.length<total&&active);
        if(active){setManaged(all);setError('');}
      }catch(e){if(active)setError(errorText(e));}
    }
    void load();return()=>{active=false;};
  },[token,root,revision]);
  const options=root?managed:companies;
  const selected=options?.find(c=>c.id===companyId);
  return <><section className="workspace-panel mb-3"><label>Company<select value={companyId??''} onChange={e=>{window.location.hash=e.target.value?path(e.target.value):'/rider-roster';}}>
    <option value="">Select company</option>{options?.map(c=><option key={c.id} value={c.id}>{c.name}{'retired' in c&&c.retired?' (retired)':''}</option>)}</select></label>
    {(error||directoryError)&&<><p className="form-error" role="alert">{error||directoryError}</p>{root&&<button className="secondary-button" onClick={()=>setRevision(n=>n+1)}>Try again</button>}</>}
    {!options&&!error&&!directoryError&&<p className="muted">Loading companies…</p>}
    {options&&companyId&&!selected&&<p className="form-error">This company is outside your available scope.</p>}
  </section>
  {selected?(membershipId?<EnrollmentDetail key={selected.id+membershipId} token={token} company={selected} id={membershipId}/>:<RosterDirectory key={selected.id} token={token} company={selected}/>):<p className="muted">Select a company to view its rider roster.</p>}
  </>;
}
