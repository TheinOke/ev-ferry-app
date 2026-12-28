import { useState, type FormEvent } from 'react';
import type { CreateCompanyRequest, ManagedCompany } from '../Models/Company';

interface CompanyFormProps {
  company?: ManagedCompany;
  busy: boolean;
  onSave: (input: CreateCompanyRequest) => void;
  onCancel: () => void;
}
export function CompanyForm({company,busy,onSave,onCancel}:CompanyFormProps) {
  const [code,setCode]=useState(company?.code??'');
  const [name,setName]=useState(company?.name??'');
  const valid=Boolean(code.trim()&&name.trim());
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(valid&&!busy)onSave({code:code.trim(),name:name.trim()});
  }
  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    <div className="line-form-fields">
      <label htmlFor="company-code">Company code<input id="company-code" required autoFocus value={code}
        disabled={busy} onChange={event=>setCode(event.target.value)} placeholder="e.g. EV-C001" /></label>
      <label htmlFor="company-name">Company name<input id="company-name" required value={name}
        disabled={busy} onChange={event=>setName(event.target.value)} /></label>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy||!valid}>{busy?'Saving…':company?'Save changes':'Create company'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
