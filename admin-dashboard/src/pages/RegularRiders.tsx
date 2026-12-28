import { useEffect, useState, type FormEvent } from 'react';
import { changeRiderPhone, editRider, getRider, getRiderChallenge, liftRestriction, listRegistrations, listRestrictions, listRiders, registerRider, resendRiderChallenge, restrictRider } from '../ApiRequests/internal/riders';
import type { RiderChallenge, RiderList, RiderProfile, RiderRestrictionHistory } from '../Models/Rider';
import { ApiRequestError } from '../ApiRequests/internal/request';

const base = '#/customer-service/riders';
const dateTime = (value: string | null) => value ? new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Yangon',
}).format(new Date(value)) : 'Indefinite';
const label = (state: string) => state.charAt(0).toUpperCase() + state.slice(1);
const message = (error: unknown) => error instanceof Error ? error.message : 'Unable to complete the request';
const phonePattern = /^\+[1-9][0-9]{7,14}$/;

function BookingBadge({ access }: { access: RiderProfile['bookingAccess'] }) {
  return <span className={access === 'allowed' ? 'line-status-active' : 'user-status-inactive'}>{label(access)}</span>;
}

function ChallengeStatus({ challenge, token, onChange }: { challenge: RiderChallenge; token: string; onChange: (value: RiderChallenge) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function refresh() {
    setBusy(true); setError('');
    try { onChange(await getRiderChallenge(token, challenge.id)); }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <section className="workspace-panel mt-3" aria-label="Verification request">
    <h3>Verification {challenge.status}</h3>
    <p className="muted">The rider verifies the code sent to the phone. Share the verification request ID with the rider.</p>
    <dl className="grid gap-2 mt-3">
      <div><dt>Phone</dt><dd>{challenge.phone}</dd></div>
      <div><dt>Request ID</dt><dd className="break-all">{challenge.id}</dd></div>
      <div><dt>Expires (Yangon)</dt><dd>{dateTime(challenge.expiresAt)}</dd></div>
    </dl>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="secondary-button mt-3 mr-2" disabled={busy} onClick={()=>void refresh()}>Refresh status</button>
    {['pending','expired'].includes(challenge.status) && <button className="secondary-button mt-3" disabled={busy} onClick={async () => {
      setBusy(true); setError('');
      try { onChange(await resendRiderChallenge(token, challenge)); } catch (e) { setError(message(e)); } finally { setBusy(false); }
    }}>Resend OTP</button>}
  </section>;
}

function RiderDirectory({ token }: { token: string }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState({ search: '', bookingAccess: '', phoneVerified: '', registeredFrom:'', registeredTo:'', page: 1 });
  const [result, setResult] = useState<RiderList>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [registering, setRegistering] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [challenge, setChallenge] = useState<RiderChallenge>();
  const [requests, setRequests] = useState<RiderChallenge[]>([]);
  const [requestError, setRequestError] = useState('');
  const refresh = () => setRevision(value => value + 1);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    const params = new URLSearchParams({ page: String(query.page), pageSize: '25' });
    for (const key of ['search','bookingAccess','phoneVerified','registeredFrom','registeredTo'] as const) if (query[key]) params.set(key,query[key]);
    listRiders(token,params).then(value => { if (active) setResult(value); }).catch(e => { if (active) setError(message(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token,query,revision]);
  useEffect(() => {
    let active = true;
    listRegistrations(token).then(value => { if (active) { setRequests(value.items); setRequestError(''); } })
      .catch(e => { if (active) setRequestError(message(e)); });
    return () => { active = false; };
  }, [token,revision]);
  useEffect(() => {
    window.addEventListener('focus',refresh);
    return () => window.removeEventListener('focus',refresh);
  },[]);
  async function register(event: FormEvent) {
    event.preventDefault(); setBusy(true); setActionError('');
    try {
      setChallenge(await registerRider(token,fullName,phone)); setRegistering(false); setFullName(''); setPhone(''); refresh();
    } catch (e) { setActionError(message(e)); } finally { setBusy(false); }
  }
  return <section aria-labelledby="riders-title">
    <div className="line-page-header"><h2 className="dashboard-page-title" id="riders-title">Riders</h2>
      <button className="primary-button" onClick={() => { setRegistering(true); setChallenge(undefined); setActionError(''); }}>Register rider</button></div>
    {registering && <section className="workspace-panel mt-3"><h3>Register rider</h3>
      <form className="line-form" onSubmit={register}>
        <div className="line-form-fields"><label>Full name<input required value={fullName} onChange={e=>setFullName(e.target.value)}/></label>
          <label>Phone number<input type="tel" required placeholder="+959123456789" value={phone} onChange={e=>setPhone(e.target.value)}/></label></div>
        {actionError && <p className="form-error" role="alert">{actionError}</p>}
        <div className="flex gap-2"><button className="primary-button" disabled={busy || !fullName.trim() || !phonePattern.test(phone)}>Send verification</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={()=>setRegistering(false)}>Cancel</button></div>
      </form></section>}
    {challenge && <ChallengeStatus token={token} challenge={challenge} onChange={value=>{setChallenge(value);refresh();}}/>}
    <section className="workspace-panel line-list mt-3" aria-label="Regular riders">
      <form className="line-filters" onSubmit={e=>{e.preventDefault();setQuery(q=>({...q,search:search.trim(),page:1}));}}>
        <label>Search riders<input type="search" placeholder="Name or phone" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <button className="secondary-button">Search</button>
        <label>Booking access<select value={query.bookingAccess} onChange={e=>setQuery(q=>({...q,bookingAccess:e.target.value,page:1}))}>
          <option value="">All</option><option value="allowed">Allowed</option><option value="restricted">Restricted</option><option value="inactive">Inactive</option></select></label>
        <label>Phone verified<select value={query.phoneVerified} onChange={e=>setQuery(q=>({...q,phoneVerified:e.target.value,page:1}))}>
          <option value="">All</option><option value="true">Yes</option><option value="false">No</option></select></label>
        <label>Registered from<input type="date" value={query.registeredFrom} onChange={e=>setQuery(q=>({...q,registeredFrom:e.target.value,page:1}))}/></label>
        <label>Registered to<input type="date" value={query.registeredTo} onChange={e=>setQuery(q=>({...q,registeredTo:e.target.value,page:1}))}/></label>
        <button type="button" className="secondary-button" onClick={()=>{setSearch('');setQuery({search:'',bookingAccess:'',phoneVerified:'',registeredFrom:'',registeredTo:'',page:1});}}>Clear</button>
      </form>
      {loading ? <p className="muted" role="status">Loading riders…</p> : error ? <><p className="form-error" role="alert">{error}</p><button className="secondary-button" onClick={refresh}>Try again</button></> : result && <>
        {result.items.length ? <div className="line-table-wrap"><table className="line-table"><thead><tr>
          <th>Rider</th><th>Phone</th><th>Verified</th><th>Booking access</th><th>Registered (Yangon)</th><th>Actions</th></tr></thead>
          <tbody>{result.items.map(rider=><tr key={rider.id}><td>{rider.fullName}</td><td>{rider.phone ?? '—'}</td>
            <td>{rider.phoneVerified?'Yes':'No'}</td><td><BookingBadge access={rider.bookingAccess}/></td><td>{dateTime(rider.registeredAt)}</td>
            <td><a className="dashboard-return" aria-label={'View '+rider.fullName} href={base+'/'+rider.id}>View</a></td></tr>)}</tbody></table></div>
          : <p className="muted py-5">No riders match the current filters.</p>}
        <footer className="line-pagination"><span>{result.total} riders · Page {result.page} of {Math.max(1,Math.ceil(result.total/result.pageSize))}</span>
          <div className="flex gap-2"><button className="secondary-button" disabled={query.page<=1} onClick={()=>setQuery(q=>({...q,page:q.page-1}))}>Previous</button>
          <button className="secondary-button" disabled={query.page*result.pageSize>=result.total} onClick={()=>setQuery(q=>({...q,page:q.page+1}))}>Next</button></div></footer>
      </>}
    </section>
    <section className="workspace-panel mt-3"><div className="line-page-header"><h3>Assisted registrations</h3><button className="secondary-button" onClick={refresh}>Refresh</button></div>
      {requestError && <p className="form-error" role="alert">{requestError}</p>}
      {requests.length ? <div className="line-table-wrap"><table className="line-table"><thead><tr><th>Rider</th><th>Phone</th><th>Status</th><th>Expires</th><th>Action</th></tr></thead>
        <tbody>{requests.map(item=><tr key={item.id}><td>{item.fullName}</td><td>{item.phone}</td><td>{label(item.status)}</td><td>{dateTime(item.expiresAt)}</td>
          <td>{item.status==='completed'&&item.resultRiderId?<a href={base+'/'+item.resultRiderId}>View rider</a>:<button className="secondary-button" onClick={()=>setChallenge(item)}>View request</button>}</td></tr>)}</tbody></table></div>
        : <p className="muted">No assisted registrations.</p>}
    </section>
  </section>;
}

type DetailAction = 'edit' | 'phone' | 'restrict' | 'lift';
function RiderDetail({ token, riderId }: { token: string; riderId: string }) {
  const [rider, setRider] = useState<RiderProfile>();
  const [history, setHistory] = useState<RiderRestrictionHistory[]>([]);
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(true);
  const [revision,setRevision] = useState(0);
  const [action,setAction] = useState<DetailAction>();
  const [value,setValue] = useState('');
  const [indefinite,setIndefinite] = useState(false);
  const [expires,setExpires] = useState('');
  const [busy,setBusy] = useState(false);
  const [actionError,setActionError] = useState('');
  const [notice,setNotice] = useState('');
  const [challenge,setChallenge] = useState<RiderChallenge>();
  const refresh = () => setRevision(n=>n+1);
  useEffect(() => {
    let active=true;
    setLoading(true); setError('');
    Promise.all([getRider(token,riderId),listRestrictions(token,riderId)]).then(([profile,rows])=>{
      if(active){setRider(profile);setHistory(rows);}
    }).catch(e=>{if(active){setRider(undefined);setHistory([]);setError(e instanceof ApiRequestError&&e.status===404?'This rider is outside your available scope.':message(e));}})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[token,riderId,revision]);
  useEffect(()=>{window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
  function open(next: DetailAction) {
    setAction(next); setValue(next==='edit' ? rider?.fullName ?? '' : ''); setExpires(''); setIndefinite(false); setActionError('');setNotice('');
  }
  async function submit(event: FormEvent) {
    event.preventDefault();if(!rider||!action)return;
    setBusy(true);setActionError('');
    try {
      if(action==='edit'){await editRider(token,riderId,value);setNotice('Rider profile updated.');}
      if(action==='phone'){setChallenge(await changeRiderPhone(token,riderId,value));setNotice('Phone verification requested.');}
      if(action==='restrict'){await restrictRider(token,riderId,value,indefinite?null:expires+':00+06:30');setNotice('Booking access restricted.');}
      if(action==='lift'&&rider.activeRestriction){await liftRestriction(token,riderId,rider.activeRestriction.id,value);setNotice('Booking access restored.');}
      setAction(undefined);refresh();
    } catch(e){setActionError(message(e));} finally{setBusy(false);}
  }
  const actionTitle=action==='edit'?'Edit name':action==='phone'?'Change phone':action==='restrict'?'Restrict booking access':'Lift restriction';
  return <section><a className="dashboard-return" href={base}>← Riders</a>
    {loading&&<p role="status" className="muted">Loading rider…</p>}
    {error&&<><p role="alert" className="form-error">{error}</p><button className="secondary-button" onClick={refresh}>Try again</button></>}
    {rider&& !error && <>
      <div className="line-page-header"><h2 className="dashboard-page-title">{rider.fullName}</h2><BookingBadge access={rider.bookingAccess}/></div>
      {notice&&<p className="form-notice" role="status">{notice}</p>}
      <section className="workspace-panel"><h3>Profile</h3>
        <dl className="grid gap-3 sm:grid-cols-2"><div><dt>Phone</dt><dd>{rider.phone??'—'} · {rider.phoneVerified?'Verified':'Unverified'}</dd></div>
          <div><dt>Registered (Yangon)</dt><dd>{dateTime(rider.registeredAt)}</dd></div><div><dt>Rider ID</dt><dd className="break-all">{rider.id}</dd></div>
          <div><dt>Account status</dt><dd>{label(rider.accountStatus)}</dd></div></dl>
        <div className="flex gap-2 flex-wrap mt-3"><button className="secondary-button" onClick={()=>open('edit')}>Edit name</button>
          <button className="secondary-button" onClick={()=>open('phone')}>Change phone</button>
          <button className={rider.activeRestriction?'secondary-button':'line-danger-button'} onClick={()=>open(rider.activeRestriction?'lift':'restrict')}>
            {rider.activeRestriction?'Lift restriction':'Restrict booking access'}</button><button className="secondary-button" onClick={refresh}>Refresh</button></div>
      </section>
      {challenge&&<ChallengeStatus token={token} challenge={challenge} onChange={value=>{setChallenge(value);if(value.status==='completed')refresh();}}/>}
      {action&&<section className="workspace-panel mt-3"><h3>{actionTitle}</h3>
        <form className="line-form" onSubmit={submit}>
          <label>{action==='edit'?'Full name':action==='phone'?'New phone number':action==='lift'?'Resolution reason':'Reason'}
            {action==='restrict'||action==='lift'?<textarea required value={value} onChange={e=>setValue(e.target.value)}/>
              :<input type={action==='phone'?'tel':'text'} required value={value} onChange={e=>setValue(e.target.value)}/>}</label>
          {action==='restrict'&&<><label>Duration<select value={indefinite?'indefinite':'temporary'} onChange={e=>setIndefinite(e.target.value==='indefinite')}>
            <option value="temporary">Temporary</option><option value="indefinite">Indefinite</option></select></label>
            {!indefinite&&<label>Expiry (Asia/Yangon)<input type="datetime-local" required value={expires} onChange={e=>setExpires(e.target.value)}/></label>}
            <p className="muted">New bookings will be blocked. Sign-in, wallet access and confirmed bookings remain available.</p></>}
          {actionError&&<p className="form-error" role="alert">{actionError}</p>}
          <div className="flex gap-2"><button className="primary-button" disabled={busy||!value.trim()||(action==='phone'&&!phonePattern.test(value))||(action==='restrict'&&!indefinite&&!expires)}>
            {action==='edit'?'Save name':action==='phone'?'Send verification':action==='restrict'?'Restrict':'Lift restriction'}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={()=>setAction(undefined)}>Cancel</button></div>
        </form></section>}
      <section className="workspace-panel mt-3"><h3>Booking restriction</h3>
        {rider.activeRestriction?<dl className="grid gap-2"><div><dt>Reason</dt><dd>{rider.activeRestriction.reason}</dd></div>
          <div><dt>Starts (Yangon)</dt><dd>{dateTime(rider.activeRestriction.startsAt)}</dd></div><div><dt>Expires (Yangon)</dt><dd>{dateTime(rider.activeRestriction.expiresAt)}</dd></div></dl>:<p>Booking access is {rider.bookingAccess}.</p>}
        <h3 className="mt-4">Restriction history</h3>
        {history.length?<div className="line-table-wrap"><table className="line-table"><thead><tr><th>Starts</th><th>Reason</th><th>Expires</th><th>Applied by</th><th>Status</th><th>Resolution</th></tr></thead>
          <tbody>{history.map(item=><tr key={item.id}><td>{dateTime(item.startsAt)}</td><td>{item.reason}</td><td>{dateTime(item.expiresAt)}</td>
            <td>{item.createdBy}</td><td>{label(item.status)}</td><td>{item.liftReason??'—'} {item.liftedBy&&(' · '+item.liftedBy)}</td></tr>)}</tbody></table></div>:<p className="muted">No restriction history.</p>}
      </section>
      <section className="workspace-panel mt-3"><h3>Rider activity</h3><p className="muted">Bookings, Ride History, Wallet and Support Requests will be available in subsequent modules.</p></section>
    </>}
  </section>;
}

export function RegularRiders({ token, riderId }: { token:string; riderId?:string }) {
  return riderId ? <RiderDetail key={riderId} token={token} riderId={riderId}/> : <RiderDirectory token={token}/>;
}
