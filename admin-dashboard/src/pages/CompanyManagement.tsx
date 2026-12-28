import { useEffect } from 'react';
import { createCompany,getManagedCompany,listManagedCompanies,retireCompany,updateCompany } from '../ApiRequests/internal/companies';
import { CompanyForm } from '../components/CompanyForm';
import type { CompanyDetails,CompanyRetirementBlockers,CreateCompanyRequest,ListCompaniesQuery,ManagedCompany } from '../Models/Company';
import { useRecordManagement } from '../utility/useRecordManagement';

type CompanyRecord=ManagedCompany & Partial<Pick<CompanyDetails,'currentBillingAgreement'|'retirementBlockers'>>;
const companyApi={list:listManagedCompanies,get:getManagedCompany,create:createCompany,update:updateCompany,retire:retireCompany,
  label:(company:ManagedCompany)=>company.code};

function blockersText(blockers?:CompanyRetirementBlockers) {
  if(!blockers)return [];
  return [
    [blockers.currentOrFutureMemberships,'current or future ferry memberships'],
    [blockers.confirmedSponsoredBookings,'confirmed sponsored bookings'],
    [blockers.activeCoveredRides,'active covered rides'],
  ].filter(([count])=>Number(count)>0).map(([count,label])=>`${count} ${label}`);
}
function CompanyDetailsPanel({record}:{record:CompanyRecord}) {
  const agreement=record.currentBillingAgreement;
  return <dl className="line-details">
    <div><dt>Company code</dt><dd>{record.code}</dd></div>
    <div><dt>Company name</dt><dd>{record.name}</dd></div>
    <div><dt>Status</dt><dd className="capitalize">{record.status}</dd></div>
    <div><dt>Created on</dt><dd>{new Date(record.createdAt).toLocaleDateString()}</dd></div>
    {record.retiredAt&&<div><dt>Retired on</dt><dd>{new Date(record.retiredAt).toLocaleDateString()}</dd></div>}
    <div><dt>Active HR</dt><dd>{record.activeHrCount}</dd></div>
    <div><dt>Enrolled riders</dt><dd>{record.enrolledRiderCount}</dd></div>
    <div><dt>Pending registrations</dt><dd>{record.pendingRegistrationCount}</dd></div>
    <div><dt>Current monthly fee</dt><dd>{agreement?`${BigInt(agreement.monthlyFeeMmk).toLocaleString()} MMK`:'No current agreement'}</dd></div>
    {agreement&&<div><dt>Agreement period</dt><dd>{agreement.effectiveFrom} – {agreement.effectiveUntil?`${agreement.effectiveUntil} (exclusive)`:'Ongoing'}</dd></div>}
  </dl>;
}
export function CompanyManagement({token,onDirectoryChanged}:{token:string;onDirectoryChanged:()=>void}) {
  const {search,setSearch,query,setQuery,result,loading,listError,action,actionError,busy,notice,
    actionHeading,submitSearch,add,open,save,retire,cancelAction,refresh,pages}=useRecordManagement<CompanyRecord,CreateCompanyRequest>(token,companyApi);
  useEffect(()=>{if(notice)onDirectoryChanged();},[notice,onDirectoryChanged]);
  const blockers=action&&action.kind!=='create'?blockersText(action.record.retirementBlockers):[];
  return <section aria-labelledby="companies-management-title">
    <div className="line-page-header"><h2 id="companies-management-title" className="dashboard-page-title">Companies</h2>
      <button className="primary-button" disabled={busy} onClick={add}>Add company</button></div>
    {notice&&<p className="form-notice" role="status">{notice}</p>}
    {actionError&&!action&&<p className="form-error mt-4" role="alert">{actionError}</p>}
    {action&&<section className="workspace-panel" aria-labelledby="company-action-title">
      <h3 ref={actionHeading} tabIndex={-1} id="company-action-title" className="text-lg font-semibold">
        {action.kind==='create'?'New company':action.kind==='edit'?'Edit company':action.kind==='retire'?'Retire company':'Company details'}
      </h3>
      {actionError&&<p className="form-error mt-3" role="alert">{actionError}</p>}
      {(action.kind==='create'||action.kind==='edit')&&<CompanyForm key={action.kind==='create'?'create':action.record.id}
        company={action.kind==='edit'?action.record:undefined} busy={busy} onSave={values=>void save(values)} onCancel={cancelAction}/>}
      {action.kind==='view'&&<>
        <CompanyDetailsPanel record={action.record}/>
        {action.record.status==='active'&&blockers.length>0&&<p className="form-notice">Retirement unavailable. Resolve {blockers.join(', ')} first.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {action.record.status==='active'&&<>
            <a className="secondary-button" href={`#/users-and-roles?companyId=${action.record.id}`}>Manage HR users</a>
            <button className="secondary-button" disabled={busy} onClick={()=>void open('edit',action.record.id)}>Edit company</button>
          </>}
          <button className="secondary-button" onClick={cancelAction}>Close</button>
        </div>
      </>}
      {action.kind==='retire'&&<>
        <p className="muted mt-3">Retire {action.record.name}? Its history and invoices will remain, and HR access to this company will end.</p>
        {blockers.length>0&&<p className="form-error mt-3">Resolve {blockers.join(', ')} before retiring this company.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="line-danger-button" disabled={busy||blockers.length>0} onClick={()=>void retire()}>{busy?'Retiring…':'Retire company'}</button>
          <button className="secondary-button" disabled={busy} onClick={cancelAction}>Cancel</button>
        </div>
      </>}
    </section>}
    <section className="workspace-panel line-list" aria-label="Company list" aria-busy={loading}>
      <form className="line-filters" onSubmit={submitSearch}>
        <label htmlFor="company-search">Search companies<input id="company-search" type="search" value={search}
          onChange={event=>setSearch(event.target.value)} placeholder="Company name or code"/></label>
        <button className="secondary-button">Search</button>
        <label htmlFor="company-status">Status<select id="company-status" value={query.status}
          onChange={event=>setQuery(current=>({...current,status:event.target.value as Required<ListCompaniesQuery>['status'],page:1}))}>
          <option value="active">Active</option><option value="retired">Retired</option><option value="all">All</option>
        </select></label>
      </form>
      {loading?<p className="muted" role="status">Loading companies…</p>:listError?<div className="mt-4">
        <p className="form-error" role="alert">{listError}</p><button className="secondary-button mt-3" onClick={refresh}>Try again</button>
      </div>:result&&<>
        {result.items.length===0?<p className="muted py-5">No companies match the current filters.</p>:<div className="line-table-wrap">
          <table className="line-table company-table"><thead><tr><th scope="col">Code</th><th scope="col">Company name</th>
            <th scope="col">HR</th><th scope="col">Riders</th><th scope="col">Pending</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{result.items.map(company=><tr key={company.id}>
              <td className="font-semibold text-slate-950">{company.code}</td><td className="line-table-description">{company.name}</td>
              <td>{company.activeHrCount}</td><td>{company.enrolledRiderCount}</td><td>{company.pendingRegistrationCount}</td>
              <td><span className={company.status==='active'?'line-status-active':'line-status-retired'}>{company.status}</span></td>
              <td><div className="line-table-actions">
                <button aria-label={`View ${company.code}`} disabled={busy} onClick={()=>void open('view',company.id)}>View</button>
                {company.status==='active'&&<>
                  <button aria-label={`Edit ${company.code}`} disabled={busy} onClick={()=>void open('edit',company.id)}>Edit</button>
                  <button aria-label={`Retire ${company.code}`} disabled={busy} onClick={()=>void open('retire',company.id)}>Retire</button>
                </>}
              </div></td>
            </tr>)}</tbody></table></div>}
        <footer className="line-pagination"><span>{result.total} {result.total===1?'company':'companies'} · Page {query.page} of {pages}</span>
          <div className="flex gap-2"><button className="secondary-button" disabled={query.page===1}
            onClick={()=>setQuery(current=>({...current,page:current.page-1}))}>Previous</button>
          <button className="secondary-button" disabled={query.page>=pages}
            onClick={()=>setQuery(current=>({...current,page:current.page+1}))}>Next</button></div></footer>
      </>}
    </section>
  </section>;
}
