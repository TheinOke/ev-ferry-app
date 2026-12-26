/** Provides driver management, availability controls, and phone number changes. */
import { changeDriverPhone, createDriver, getDriver, listDrivers, retireDriver, updateDriver } from '../ApiRequests/internal/drivers';
import { AvailabilityToggle } from '../components/AvailabilityToggle';
import { DriverForm, DriverPhoneForm } from '../components/DriverForm';
import type { Driver, ListDriversQuery } from '../Models/Driver';
import { useRecordManagement } from '../utility/useRecordManagement';

const driverApi = { list: listDrivers, get: getDriver, create: createDriver, update: updateDriver, retire: retireDriver,
  label: (driver: Driver) => driver.fullName };

const actionTitles = { create: 'New driver', edit: 'Edit driver', retire: 'Retire driver', view: 'Driver details', custom: 'Change phone number' };

/** Displays driver filters, records, availability, and management actions. */
export function Drivers({ token }: { token: string }) {
  const { search, setSearch, query, setQuery, result, loading, listError, action, actionError, busy, notice,
    actionHeading, submitSearch, add, open, save, updateFields, retire, completeCustomAction, cancelAction, refresh, pages } = useRecordManagement(token, driverApi);

  return <section aria-labelledby="drivers-title">
    <div className="line-page-header">
      <h2 id="drivers-title" className="dashboard-page-title">Drivers</h2>
      <button className="primary-button" disabled={busy} onClick={add}>Add driver</button>
    </div>
    {notice && <p className="form-notice" role="status">{notice}</p>}
    {actionError && !action && <p className="form-error mt-4" role="alert">{actionError}</p>}
    {action && <section className="workspace-panel" aria-labelledby="driver-action-title">
      <h3 ref={actionHeading} tabIndex={-1} id="driver-action-title" className="text-lg font-semibold">{actionTitles[action.kind]}</h3>
      {actionError && <p className="form-error mt-3" role="alert">{actionError}</p>}
      {(action.kind === 'create' || action.kind === 'edit') && <DriverForm
        key={action.kind === 'create' ? 'create' : action.record.id}
        driver={action.kind === 'edit' ? action.record : undefined}
        busy={busy} onSave={(values, updates) => void save(values, updates)} onCancel={cancelAction} />}
      {action.kind === 'custom' && <DriverPhoneForm key={action.record.id} driver={action.record} busy={busy}
        onSave={phone => void completeCustomAction(driver => changeDriverPhone(token, driver.id, { phone }),
          changed => `${changed.fullName}'s phone number was changed. Previous sessions have been revoked.`)}
        onCancel={cancelAction} />}
      {action.kind === 'view' && <>
        <dl className="line-details">
          <div><dt>Full name</dt><dd>{action.record.fullName}</dd></div>
          <div><dt>Phone number</dt><dd>{action.record.phone ?? '—'}</dd></div>
          <div><dt>Driving licence number</dt><dd>{action.record.licenseNumber ?? '—'}</dd></div>
          <div><dt>Availability</dt><dd>{action.record.available ? 'Available' : 'Unavailable'}</dd></div>
          <div><dt>Status</dt><dd className="capitalize">{action.record.status}</dd></div>
          <div><dt>Assignment status</dt><dd>{action.record.runningAssignmentLocked ? 'Running departure'
            : action.record.retirementLocked ? 'Active assignments' : 'No active assignments'}</dd></div>
          {action.record.retiredAt && <div><dt>Retired on</dt><dd>{new Date(action.record.retiredAt).toLocaleDateString()}</dd></div>}
        </dl>
        <button className="secondary-button" onClick={cancelAction}>Close</button>
      </>}
      {action.kind === 'retire' && <>
        <p className="muted">Retire {action.record.fullName}? Active departures and weekly timetables must be reassigned first. Historical assignments will be preserved.</p>
        {action.record.retirementLocked && <p className="form-error mt-3" role="alert">This driver has active assignments. Reassign them before retiring this driver.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="line-danger-button" disabled={busy || action.record.retirementLocked} onClick={() => void retire()}>{busy ? 'Retiring…' : 'Retire driver'}</button>
          <button className="secondary-button" disabled={busy} onClick={cancelAction}>Cancel</button>
        </div>
      </>}
    </section>}

    <section className="workspace-panel line-list" aria-label="Driver list" aria-busy={loading}>
      <form className="line-filters" onSubmit={submitSearch}>
        <label htmlFor="driver-search">Search drivers
          <input id="driver-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, phone or licence number" />
        </label>
        <button className="secondary-button">Search</button>
        <label htmlFor="driver-status">Status
          <select id="driver-status" value={query.status} onChange={event => setQuery(current => ({ ...current, status: event.target.value as Required<ListDriversQuery>['status'], page: 1 }))}>
            <option value="active">Active</option><option value="retired">Retired</option><option value="all">All</option>
          </select>
        </label>
        <label htmlFor="driver-availability-filter">Availability
          <select id="driver-availability-filter" value={query.available === undefined ? 'all' : String(query.available)} onChange={event => {
            const value = event.target.value;
            setQuery(current => ({ ...current, available: value === 'all' ? undefined : value === 'true', page: 1 }));
          }}>
            <option value="all">All</option><option value="true">Available</option><option value="false">Unavailable</option>
          </select>
        </label>
      </form>
      {loading ? <p className="muted" role="status">Loading drivers…</p> : listError ? <div className="mt-4">
        <p className="form-error" role="alert">{listError}</p>
        <button className="secondary-button mt-3" onClick={refresh}>Try again</button>
      </div> : result && <>
        {result.items.length === 0 ? <p className="muted py-5">No drivers match the current filters.</p> : <div className="line-table-wrap">
          <table className="line-table driver-table">
            <thead><tr><th scope="col">Full name</th><th scope="col">Phone number</th><th scope="col">Licence number</th><th scope="col">Availability</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{result.items.map(driver => <tr key={driver.id}>
              <td className="font-semibold text-slate-950">{driver.fullName}</td>
              <td className="whitespace-nowrap">{driver.phone ?? '—'}</td>
              <td className="line-table-description">{driver.licenseNumber ?? '—'}</td>
              <td>{driver.status === 'active' ? <>
                <AvailabilityToggle available={driver.available} disabled={busy || loading || action !== null || (driver.runningAssignmentLocked && driver.available)}
                  label={`Availability for ${driver.fullName}`} onChange={available => void updateFields(driver.id, { available }, changed =>
                    `${changed.fullName} is now ${changed.available ? 'available' : 'unavailable'}.`)} />
                {driver.runningAssignmentLocked && <span className="block text-xs text-slate-500">Running departure</span>}
              </> : <span className="text-sm text-slate-600">{driver.available ? 'Available' : 'Unavailable'}</span>}</td>
              <td><span className={driver.status === 'active' ? 'line-status-active' : 'line-status-retired'}>{driver.status}</span>
                {driver.status === 'active' && driver.retirementLocked && <span className="block mt-1 text-xs text-slate-500">Assigned</span>}</td>
              <td><div className="line-table-actions driver-table-actions">
                <button aria-label={`View ${driver.fullName}`} disabled={busy} onClick={() => void open('view', driver.id)}>View</button>
                {driver.status === 'active' && <>
                  <button aria-label={`Edit ${driver.fullName}`} disabled={busy} onClick={() => void open('edit', driver.id)}>Edit</button>
                  <button aria-label={`Change phone number for ${driver.fullName}`} disabled={busy || driver.runningAssignmentLocked || !driver.phoneChangeAllowed}
                    title={driver.runningAssignmentLocked ? 'Replace running departure driver first' : !driver.phoneChangeAllowed ? 'Root access required' : undefined}
                    onClick={() => void open('custom', driver.id)}>Change phone</button>
                  <button aria-label={`Retire ${driver.fullName}`} disabled={busy || driver.retirementLocked}
                    title={driver.retirementLocked ? 'Reassign active departures and weekly timetables first' : undefined}
                    onClick={() => void open('retire', driver.id)}>Retire</button>
                </>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
        <footer className="line-pagination">
          <span>{result.total} {result.total === 1 ? 'driver' : 'drivers'} · Page {query.page} of {pages}</span>
          <div className="flex gap-2">
            <button className="secondary-button" disabled={query.page === 1} onClick={() => setQuery(current => ({ ...current, page: current.page - 1 }))}>Previous</button>
            <button className="secondary-button" disabled={query.page >= pages} onClick={() => setQuery(current => ({ ...current, page: current.page + 1 }))}>Next</button>
          </div>
        </footer>
      </>}
    </section>
  </section>;
}
