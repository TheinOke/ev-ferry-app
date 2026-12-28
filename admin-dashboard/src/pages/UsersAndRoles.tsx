/** Root account directory and administration actions. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getCompanies } from '../ApiRequests/internal/auth';
import { ApiRequestError } from '../ApiRequests/internal/request';
import { changeUserPhone, createUser, getRoles, getUser, listUsers, revokeUserSessions,
  updateUser, updateUserAccess, updateUserStatus } from '../ApiRequests/internal/users';
import { CreateUserForm, EditUserForm, UserPermissionForm, UserPhoneForm } from '../components/UserForms';
import type { Company } from '../Models/Company';
import type { ListUsersQuery, RoleDefinition, User, UserListResponse, UserRole } from '../Models/User';
import { getAuthErrorMessage } from '../utility/accountAccess';
import { companyAccessText, deactivationReason, roleName } from '../utility/userAccessFormats';

type UserActionKind = 'view' | 'edit' | 'access' | 'phone' | 'status' | 'revoke';
type UserAction = { kind: 'create' } | { kind: UserActionKind; record: User };
type Directory = { roles: RoleDefinition[]; companies: Company[] };
const pageSize = 25;

function actionTitle(action: UserAction) {
  if (action.kind === 'create') return 'New staff account';
  if (action.kind === 'status') return action.record.status === 'inactive' ? 'Reactivate account' : 'Deactivate account';
  return {view:'User details',edit:'Edit user',access:'Edit roles and company access',phone:'Change phone number',revoke:'Revoke sessions'}[action.kind];
}

function UserDetails({ user, roles, onClose }: {user:User;roles:RoleDefinition[];onClose:()=>void}) {
  return <>
    <dl className="line-details">
      <div><dt>Full name</dt><dd>{user.fullName}{user.self?' (you)':''}</dd></div>
      <div><dt>Phone number</dt><dd>{user.phone??'Not registered'}{user.phone&&<span className="block text-xs text-slate-500">{user.phoneVerified?'Verified':'Awaiting verification'}</span>}</dd></div>
      <div><dt>Roles</dt><dd>{user.roles.length?user.roles.map(role=>roleName(role,roles)).join(', '):'No roles assigned'}</dd></div>
      <div><dt>Company access</dt><dd>{companyAccessText(user).join(' · ')}</dd></div>
      <div><dt>Status</dt><dd className="capitalize">{user.status}</dd></div>
      <div><dt>Created on</dt><dd>{new Date(user.createdAt).toLocaleDateString()}</dd></div>
      {user.driverId&&<div><dt>Linked driver profile</dt><dd>Registered driver</dd></div>}
      {user.riderId&&<div><dt>Linked rider profile</dt><dd>Registered rider</dd></div>}
      {user.disabledAt&&<div><dt>Deactivated on</dt><dd>{new Date(user.disabledAt).toLocaleString()}</dd></div>}
      {user.retiredAt&&<div><dt>Retired on</dt><dd>{new Date(user.retiredAt).toLocaleString()}</dd></div>}
    </dl>
    {user.status==='active'&&deactivationReason(user)&&<p className="form-notice">{deactivationReason(user)}</p>}
    {user.phoneChangeLocked&&<p className="form-notice">Phone number changes require a replacement driver for running departures.</p>}
    <button className="secondary-button mt-3" onClick={onClose}>Close</button>
  </>;
}

export function UsersAndRoles({token,onSessionRevoked,initialCompanyId}: {token:string;onSessionRevoked:(message:string)=>void;initialCompanyId?:string}) {
  const [search,setSearch]=useState('');
  const [query,setQuery]=useState<Required<Pick<ListUsersQuery,'search'|'status'|'page'|'pageSize'>>&Pick<ListUsersQuery,'role'|'companyId'>>({
    search:'',status:'all',page:1,pageSize,companyId:initialCompanyId,role:initialCompanyId?'company_hr':undefined,
  });
  const [result,setResult]=useState<UserListResponse|null>(null);
  const [loading,setLoading]=useState(true);
  const [listError,setListError]=useState('');
  const [directory,setDirectory]=useState<Directory|null>(null);
  const [directoryError,setDirectoryError]=useState('');
  const [directoryRevision,setDirectoryRevision]=useState(0);
  const [revision,setRevision]=useState(0);
  const [action,setAction]=useState<UserAction|null>(null);
  const [actionError,setActionError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const heading=useRef<HTMLHeadingElement>(null);
  const roles=directory?.roles??[];
  const companies=directory?.companies??[];
  const pages=Math.max(1,Math.ceil((result?.total??0)/pageSize));

  function accessChanged(error:unknown) {
    if(error instanceof ApiRequestError&&(error.status===401||error.status===403)) {
      onSessionRevoked('Your dashboard access has changed. Sign in again.');
      return true;
    }
    return false;
  }
  useEffect(()=>{
    const request=new AbortController();
    setDirectoryError('');
    void Promise.all([getRoles(token,request.signal),getCompanies(token)]).then(([roleResult,companyResult])=>{
      if(!request.signal.aborted)setDirectory({roles:roleResult.items,companies:companyResult.companies});
    }).catch(error=>{
      if(request.signal.aborted)return;
      if(error instanceof ApiRequestError&&(error.status===401||error.status===403))
        onSessionRevoked('Your dashboard access has changed. Sign in again.');
      else setDirectoryError(getAuthErrorMessage(error));
    });
    return ()=>request.abort();
  },[token,directoryRevision,onSessionRevoked]);
  useEffect(()=>{
    const request=new AbortController();
    setLoading(true);setListError('');
    void listUsers(token,query,request.signal).then(data=>{
      if(request.signal.aborted)return;
      const last=Math.max(1,Math.ceil(data.total/pageSize));
      if(data.page>last){setQuery(current=>({...current,page:last}));return;}
      setResult(data);setLoading(false);
    }).catch(error=>{
      if(request.signal.aborted)return;
      if(error instanceof ApiRequestError&&(error.status===401||error.status===403))
        onSessionRevoked('Your dashboard access has changed. Sign in again.');
      else {setListError(getAuthErrorMessage(error));setLoading(false);}
    });
    return ()=>request.abort();
  },[token,query,revision,onSessionRevoked]);
  useEffect(()=>{
    if(action&&action.kind!=='create'&&action.kind!=='edit'&&action.kind!=='phone')heading.current?.focus();
  },[action]);
  function refresh(){setRevision(current=>current+1);}
  function close(){setAction(null);setActionError('');}
  function add(){setAction({kind:'create'});setActionError('');setNotice('');}
  function submitSearch(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setQuery(current=>({...current,search:search.trim(),page:1}));
  }
  async function open(kind:UserActionKind,id:string){
    if(busy)return;
    setBusy(true);setAction(null);setActionError('');setNotice('');
    try{
      const user=await getUser(token,id);
      setAction({kind:user.status==='retired'&&kind!=='revoke'?'view':kind,record:user});
    }catch(error){if(!accessChanged(error))setActionError(getAuthErrorMessage(error));}
    finally{setBusy(false);}
  }

  async function perform(operation:()=>Promise<User|void>,message:string,endsOwnSession=false){
    if(busy)return;
    setBusy(true);setActionError('');setNotice('');
    try{
      await operation();
      if(endsOwnSession){onSessionRevoked(message+' Sign in again.');return;}
      setNotice(message);close();refresh();
    }catch(error){if(!accessChanged(error))setActionError(getAuthErrorMessage(error));}
    finally{setBusy(false);}
  }
  const record=action&&action.kind!=='create'?action.record:null;
  const activeDirectory=directory!==null&&!directoryError;
  return <section aria-labelledby="users-title">
    <div className="line-page-header">
      <h2 className="dashboard-page-title" id="users-title">Users &amp; Roles</h2>
      <button className="primary-button" disabled={busy} onClick={add}>Add staff account</button>
    </div>
    {notice&&<p className="form-notice" role="status">{notice}</p>}
    {directoryError&&<div className="mt-4" role="alert">
      <p className="form-error">{directoryError}</p>
      <button className="secondary-button mt-2" onClick={()=>setDirectoryRevision(value=>value+1)}>Retry role and company directory</button>
    </div>}
    {actionError&&!action&&<p className="form-error mt-4" role="alert">{actionError}</p>}
    {action&&<section className="workspace-panel" aria-labelledby="user-action-title">
      <h3 className="text-lg font-semibold" id="user-action-title" ref={heading} tabIndex={-1}>{actionTitle(action)}</h3>
      {actionError&&<p className="form-error mt-3" role="alert">{actionError}</p>}
      {(action.kind==='create'||action.kind==='access')&&!activeDirectory&&<div className="mt-3">
        <p className="muted" role="status">{directoryError?'Role and company directory unavailable. Retry above.':'Loading roles and companies…'}</p>
        <button className="secondary-button mt-2" onClick={close}>Cancel</button>
      </div>}
      {action.kind==='create'&&activeDirectory&&<CreateUserForm definitions={roles} companies={companies} busy={busy}
        onSave={input=>void perform(()=>createUser(token,input),input.fullName+' created.')} onCancel={close}/>}
      {action.kind==='view'&&<UserDetails user={action.record} roles={roles} onClose={close}/>}
      {action.kind==='edit'&&<EditUserForm key={action.record.id} user={action.record} busy={busy}
        onSave={fullName=>void perform(()=>updateUser(token,action.record.id,{fullName}),fullName+' updated.')} onCancel={close}/>}
      {action.kind==='access'&&activeDirectory&&<UserPermissionForm key={action.record.id} user={action.record} definitions={roles} companies={companies} busy={busy}
        onSave={input=>void perform(()=>updateUserAccess(token,action.record.id,input),'Permissions updated. Existing sessions revoked.',action.record.self)} onCancel={close}/>}
      {action.kind==='phone'&&<UserPhoneForm key={action.record.id} user={action.record} busy={busy}
        onSave={phone=>void perform(()=>changeUserPhone(token,action.record.id,{phone}),'Phone number changed. Existing sessions revoked.',action.record.self)} onCancel={close}/>}
      {action.kind==='status'&&record&&<>
        {record.status==='inactive'?<p className="muted">Reactivate {record.fullName}? Their assigned roles and company permissions will be restored on their next OTP sign-in.</p>:
          <p className="muted">Deactivate {record.fullName}? Sign-in will be blocked and all sessions and outstanding OTPs will be revoked. Account history and permissions will be preserved.</p>}
        {record.status==='active'&&deactivationReason(record)&&<p className="form-error mt-3" role="alert">{deactivationReason(record)}</p>}
        <div className="flex flex-wrap gap-2 mt-4">
          <button className={record.status==='inactive'?'primary-button':'line-danger-button'}
            disabled={busy||record.status==='retired'||(record.status==='active'&&!!deactivationReason(record))}
            onClick={()=>void perform(()=>updateUserStatus(token,record.id,{status:record.status==='inactive'?'active':'inactive'}),
              record.fullName+(record.status==='inactive'?' reactivated.':' deactivated.'))}>{record.status==='inactive'?'Reactivate account':'Deactivate account'}</button>
          <button className="secondary-button" disabled={busy} onClick={close}>Cancel</button>
        </div>
      </>}
      {action.kind==='revoke'&&record&&<>
        <p className="muted">Revoke all existing sessions and outstanding OTPs for {record.fullName}? {record.self?'You will need to sign in again.':'The user must sign in again.'}</p>
        <div className="flex gap-2 mt-4"><button className="line-danger-button" disabled={busy}
          onClick={()=>void perform(()=>revokeUserSessions(token,record.id),'All sessions revoked.',record.self)}>Revoke all sessions</button>
          <button className="secondary-button" disabled={busy} onClick={close}>Cancel</button></div>
      </>}
    </section>}
    <section className="workspace-panel line-list" aria-label="User list" aria-busy={loading}>
      <form className="line-filters" onSubmit={submitSearch}>
        <label>Search users<input type="search" placeholder="Full name or phone number" value={search} onChange={event=>setSearch(event.target.value)}/></label>
        <button className="secondary-button">Search</button>
        <label>Role<select value={query.role??''} onChange={event=>setQuery(current=>({...current,role:(event.target.value||undefined) as UserRole|undefined,page:1}))}>
          <option value="">All roles</option>{roles.map(role=><option key={role.role} value={role.role}>{role.name}</option>)}
        </select></label>
        <label>Assigned company<select value={query.companyId??''} onChange={event=>setQuery(current=>({...current,companyId:event.target.value||undefined,page:1}))}>
          <option value="">All companies</option>{companies.map(company=><option key={company.id} value={company.id}>{company.name}</option>)}
        </select></label>
        <label>Status<select value={query.status} onChange={event=>setQuery(current=>({...current,status:event.target.value as typeof query.status,page:1}))}>
          <option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="retired">Retired</option>
        </select></label>
      </form>
      {loading?<p className="muted" role="status">Loading users…</p>:listError?<div className="mt-3">
        <p className="form-error" role="alert">{listError}</p><button className="secondary-button mt-2" onClick={refresh}>Try again</button>
      </div>:result&&<>
        {!result.items.length?<p className="muted py-5">No users match the current filters.</p>:<div className="line-table-wrap"><table className="line-table user-table">
          <thead><tr><th scope="col">User</th><th scope="col">Roles</th><th scope="col">Company access</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
          <tbody>{result.items.map(user=><tr key={user.id}>
            <td><span className="font-semibold text-slate-950">{user.fullName}</span>{user.self&&<span className="user-self-label">You</span>}
              <span className="block mt-1 whitespace-nowrap text-xs text-slate-600">{user.phone??'No phone registered'}</span>
              {user.phone&&<span className="block text-xs text-slate-500">{user.phoneVerified?'Verified':'Unverified'}</span>}</td>
            <td>{user.roles.length?<div className="user-role-badges">{user.roles.map(role=><span key={role} className="user-role-badge">{roleName(role,roles)}</span>)}</div>:<span className="muted">None</span>}</td>
            <td className="line-table-description">{companyAccessText(user).map((label,index)=><span className="block" key={index}>{label}</span>)}</td>
            <td><span className={user.status==='active'?'line-status-active':user.status==='inactive'?'user-status-inactive':'line-status-retired'}>{user.status}</span>
              {user.status==='active'&&user.deactivationLocked&&<span className="block text-xs text-slate-500 mt-1">Protected</span>}</td>
            <td><div className="line-table-actions">
              <button aria-label={'View '+user.fullName} disabled={busy} onClick={()=>void open('view',user.id)}>View</button>
              {user.status!=='retired'&&<>
                <button aria-label={'Edit '+user.fullName} disabled={busy} onClick={()=>void open('edit',user.id)}>Edit</button>
                <button aria-label={'Edit access for '+user.fullName} disabled={busy} onClick={()=>void open('access',user.id)}>Roles &amp; companies</button>
                <button aria-label={'Change phone for '+user.fullName} disabled={busy||user.phoneChangeLocked}
                  title={user.phoneChangeLocked?'Replace running departure driver first':undefined} onClick={()=>void open('phone',user.id)}>Change phone</button>
                <button aria-label={(user.status==='inactive'?'Reactivate ':'Deactivate ')+user.fullName}
                  disabled={busy||(user.status==='active'&&!!deactivationReason(user))} title={user.status==='active'?deactivationReason(user)||undefined:undefined}
                  onClick={()=>void open('status',user.id)}>{user.status==='inactive'?'Reactivate':'Deactivate'}</button>
              </>}
              <button aria-label={'Revoke sessions for '+user.fullName} disabled={busy} onClick={()=>void open('revoke',user.id)}>Revoke sessions</button>
            </div></td>
          </tr>)}</tbody>
        </table></div>}
        <footer className="line-pagination">
          <span>{result.total} {result.total===1?'user':'users'} · Page {query.page} of {pages}</span>
          <div className="flex gap-2">
            <button className="secondary-button" disabled={query.page===1} onClick={()=>setQuery(current=>({...current,page:current.page-1}))}>Previous</button>
            <button className="secondary-button" disabled={query.page>=pages} onClick={()=>setQuery(current=>({...current,page:current.page+1}))}>Next</button>
          </div>
        </footer>
      </>}
    </section>
  </section>;
}
