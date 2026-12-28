import { useState, type FormEvent } from 'react';
import type { Company } from '../Models/Company';
import type { CreateUserRequest, RoleDefinition, StaffRole, UpdateUserAccessRequest, User } from '../Models/User';
import { roleName, sameValues } from '../utility/userAccessFormats';

const phonePattern = /^\+[1-9][0-9]{7,14}$/;
const validName = (name: string) => !!name.trim() && !name.includes('\0');

function accessValid(access: UpdateUserAccessRequest, companies: Company[], creating: boolean) {
  return (!creating || access.staffRoles.length > 0)
    && access.staffRoles.includes('company_hr') === (access.companyIds.length > 0)
    && access.companyIds.every(id => companies.some(company => company.id === id));
}

function AccessFields({ access, onChange, definitions, companies, user, busy }: {
  access: UpdateUserAccessRequest; onChange: (value: UpdateUserAccessRequest) => void;
  definitions: RoleDefinition[]; companies: Company[]; user?: User; busy: boolean;
}) {
  const wantsHr = access.staffRoles.includes('company_hr');
  const derivedRoles = user?.roles.filter(role => role === 'driver' || role === 'rider') ?? [];
  const roleOptions = definitions.filter((definition): definition is RoleDefinition & { role: StaffRole } => definition.assignable);
  function toggleRole(role: StaffRole, checked: boolean) {
    const next = checked ? [...access.staffRoles, role] : access.staffRoles.filter(value => value !== role);
    onChange({ staffRoles: next, companyIds: next.includes('company_hr') ? access.companyIds : [] });
  }
  function toggleCompany(companyId: string, checked: boolean) {
    onChange({ ...access, companyIds: checked ? [...access.companyIds, companyId] : access.companyIds.filter(id => id !== companyId) });
  }
  return <>
    <fieldset className="schedule-fieldset">
      <legend>Staff roles</legend>
      <div className="user-role-options">
        {roleOptions.map(definition => {
          const locked = definition.role === 'root_admin' && !!user?.rootRemovalLocked && access.staffRoles.includes('root_admin');
          return <label key={definition.role} className="user-role-option">
            <input type="checkbox" checked={access.staffRoles.includes(definition.role)} disabled={busy || locked}
              onChange={event => toggleRole(definition.role, event.target.checked)} />
            <span><span className="block font-semibold">{definition.name}</span>
              <span className="user-option-description">{definition.description}</span>
              {locked && <span className="user-option-description">{user?.self ? 'Your Root access is protected.' : 'The last active Root role is protected.'}</span>}
            </span>
          </label>;
        })}
      </div>
      {derivedRoles.length > 0 && <div className="mt-3">
        <p className="text-xs font-semibold text-slate-600">Linked profile roles</p>
        <div className="user-role-badges mt-1">{derivedRoles.map(role => <span className="user-role-badge" key={role}>{roleName(role,definitions)}</span>)}</div>
        <p className="muted text-xs">Managed through the linked Driver or Rider profile.</p>
      </div>}
    </fieldset>
    {wantsHr && <fieldset className="schedule-fieldset">
      <legend>Assigned companies</legend>
      <p className="muted text-xs mb-3">Select at least one company. Company HR access is limited to the selected companies.</p>
      {companies.length === 0 && <p className="form-error">There are no active companies available to assign.</p>}
      <div className="user-company-options">
        {companies.map(company => <label className="user-company-option" key={company.id}>
          <input type="checkbox" checked={access.companyIds.includes(company.id)} disabled={busy}
            onChange={event => toggleCompany(company.id, event.target.checked)}/>{company.name}
        </label>)}
        {access.companyIds.filter(id => !companies.some(c => c.id === id)).map(id => <label key={id} className="user-company-option">
          <input type="checkbox" checked disabled={busy} onChange={event => toggleCompany(id,event.target.checked)}/>
          {user?.companyAccess.companies.find(company=>company.id===id)?.name ?? 'Unavailable company'} (unavailable)
        </label>)}
      </div>
      {!access.companyIds.length && <p className="muted text-xs mt-3">Choose at least one company to grant Company HR access.</p>}
    </fieldset>}
  </>;
}

export function CreateUserForm({definitions,companies,busy,onSave,onCancel}: {
  definitions:RoleDefinition[];companies:Company[];busy:boolean;onSave:(input:CreateUserRequest)=>void;onCancel:()=>void;
}) {
  const [fullName,setFullName]=useState('');
  const [phone,setPhone]=useState('');
  const [access,setAccess]=useState<UpdateUserAccessRequest>({staffRoles:[],companyIds:[]});
  const valid=validName(fullName)&&phonePattern.test(phone.trim())&&accessValid(access,companies,true);
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(valid&&!busy)onSave({fullName:fullName.trim(),phone:phone.trim(),...access});
  }
  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    <p className="muted">Register a staff account. The user can sign in with an OTP sent to their registered phone number.</p>
    <div className="line-form-fields">
      <label>Full name<input autoFocus required value={fullName} disabled={busy} onChange={event=>setFullName(event.target.value)}/></label>
      <div><label>Phone number<input type="tel" required autoComplete="tel" placeholder="+959123456789" value={phone}
        disabled={busy} onChange={event=>setPhone(event.target.value)} pattern="\+[1-9][0-9]{7,14}"/></label>
        <p className="muted text-xs">International phone format, including the country code.</p></div>
    </div>
    <AccessFields access={access} onChange={setAccess} definitions={definitions} companies={companies} busy={busy}/>
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy||!valid}>{busy?'Creating…':'Create staff account'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

export function EditUserForm({user,busy,onSave,onCancel}: {
  user:User;busy:boolean;onSave:(fullName:string)=>void;onCancel:()=>void;
}) {
  const [fullName,setFullName]=useState(user.fullName);
  const valid=validName(fullName)&&fullName.trim()!==user.fullName;
  return <form className="line-form" onSubmit={event=>{event.preventDefault();if(valid&&!busy)onSave(fullName.trim());}} aria-busy={busy}>
    <div className="line-form-fields">
      <label>Full name<input autoFocus required value={fullName} disabled={busy} onChange={event=>setFullName(event.target.value)}/></label>
      <div><label>Registered phone<input value={user.phone??''} readOnly /></label><p className="muted text-xs">Use Change phone to update the registered number.</p></div>
    </div>
    <div className="flex gap-2"><button className="primary-button" disabled={busy||!valid}>Save changes</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}

export function UserPermissionForm({user,definitions,companies,busy,onSave,onCancel}: {
  user:User;definitions:RoleDefinition[];companies:Company[];busy:boolean;
  onSave:(access:UpdateUserAccessRequest)=>void;onCancel:()=>void;
}) {
  const original={staffRoles:user.staffRoles,companyIds:user.companyAccess.companies.map(company=>company.id)};
  const [access,setAccess]=useState<UpdateUserAccessRequest>(original);
  const changed=!sameValues(access.staffRoles,original.staffRoles)||!sameValues(access.companyIds,original.companyIds);
  const [confirmed,setConfirmed]=useState(false);
  const valid=changed&&accessValid(access,companies,false)&&(!user.rootRemovalLocked||access.staffRoles.includes('root_admin'));
  return <form className="line-form" onSubmit={event=>{event.preventDefault();if(valid&&confirmed&&!busy)onSave(access);}} aria-busy={busy}>
    <p className="muted">{user.fullName}</p>
    <p className="form-notice">Every effective permission change invalidates existing OTPs and sessions. {user.self?'You will need to sign in again.':'The user will need to sign in again.'}</p>
    <AccessFields access={access} onChange={value=>{setAccess(value);setConfirmed(false);}}
      definitions={definitions} companies={companies} user={user} busy={busy}/>
    <label className="user-confirmation">
      <input type="checkbox" checked={confirmed} disabled={busy||!valid} onChange={event=>setConfirmed(event.target.checked)}/>
      I confirm the changes and understand that all existing sessions will be revoked.
    </label>
    <div className="flex gap-2"><button className="primary-button" disabled={busy||!valid||!confirmed}>{busy?'Saving…':'Save permissions'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}

export function UserPhoneForm({user,busy,onSave,onCancel}: {
  user:User;busy:boolean;onSave:(phone:string)=>void;onCancel:()=>void;
}) {
  const [phone,setPhone]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const locked=user.phoneChangeLocked;
  const valid=phonePattern.test(phone.trim())&&phone.trim()!==user.phone;
  return <form className="line-form" onSubmit={event=>{event.preventDefault();if(valid&&confirmed&&!busy&&!locked)onSave(phone.trim());}} aria-busy={busy}>
    <p className="muted">{user.fullName} · Current number {user.phone??'Not registered'}</p>
    <p className="form-notice">Changing the number resets phone verification and invalidates existing OTPs and sessions. {user.self?'You must sign in again using the new number.':'The user must sign in again using the new number.'}</p>
    {locked&&<p className="form-error">Replace the driver on all running departures before changing the phone number.</p>}
    <div className="line-form-fields">
      <label>New phone number<input type="tel" autoFocus required pattern="\+[1-9][0-9]{7,14}" placeholder="+959123456789"
        value={phone} disabled={busy||locked} onChange={event=>{setPhone(event.target.value);setConfirmed(false);}}/></label>
    </div>
    <label className="user-confirmation"><input type="checkbox" checked={confirmed} disabled={busy||locked||!valid}
      onChange={event=>setConfirmed(event.target.checked)}/>I confirm the new phone number and session revocation.</label>
    <div className="flex gap-2">
      <button className="primary-button" disabled={busy||locked||!valid||!confirmed}>{busy?'Changing…':'Change phone number'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
