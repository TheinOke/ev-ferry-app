/** Provides the dispatch workspace for searching and managing buses. */
import { createBus, getBus, listBuses, retireBus, updateBus } from '../ApiRequests/internal/buses';
import { AvailabilityToggle } from '../components/AvailabilityToggle';
import { BusForm } from '../components/BusForm';
import type { Bus, ListBusesQuery } from '../Models/Bus';
import { useRecordManagement } from '../utility/useRecordManagement';

const busApi = { list: listBuses, get: getBus, create: createBus, update: updateBus, retire: retireBus,
  label: (bus: Bus) => bus.fleetNumber };

/** Displays bus filters, paginated records, availability controls, and management actions. */
export function Buses({ token }: { token: string }) {
  const { search, setSearch, query, setQuery, result, loading, listError, action, actionError, busy, notice,
    actionHeading, submitSearch, add, open, save, updateFields, retire, cancelAction, refresh, pages } = useRecordManagement(token, busApi);

  return <section aria-labelledby="buses-title">
    <div className="line-page-header">
      <h2 id="buses-title" className="dashboard-page-title">Buses</h2>
      <button className="primary-button" disabled={busy} onClick={add}>Add bus</button>
    </div>
    {notice && <p className="form-notice" role="status">{notice}</p>}
    {actionError && !action && <p className="form-error mt-4" role="alert">{actionError}</p>}
    {action && <section className="workspace-panel" aria-labelledby="bus-action-title">
      <h3 ref={actionHeading} tabIndex={-1} id="bus-action-title" className="text-lg font-semibold">{action.kind === 'create' ? 'New bus'
        : action.kind === 'edit' ? 'Edit bus' : action.kind === 'retire' ? 'Retire bus' : 'Bus details'}</h3>
      {actionError && <p className="form-error mt-3" role="alert">{actionError}</p>}
      {(action.kind === 'create' || action.kind === 'edit') && <BusForm
        key={action.kind === 'create' ? 'create' : action.record.id} bus={action.kind === 'edit' ? action.record : undefined}
        busy={busy} onSave={(values, updates) => void save(values, updates)} onCancel={cancelAction} />}
      {action.kind === 'view' && <>
        <dl className="line-details">
          <div><dt>Fleet number</dt><dd>{action.record.fleetNumber}</dd></div>
          <div><dt>Seat capacity</dt><dd>{action.record.seatCapacity}{action.record.capacityLocked ? ' · Locked' : ''}</dd></div>
          <div><dt>Registration number</dt><dd>{action.record.registrationNumber ?? '—'}</dd></div>
          <div><dt>Model</dt><dd>{action.record.model ?? '—'}</dd></div>
          <div><dt>Availability</dt><dd>{action.record.available ? 'Available' : 'Unavailable'}</dd></div>
          <div><dt>Status</dt><dd className="capitalize">{action.record.status}</dd></div>
          {action.record.retiredAt && <div><dt>Retired on</dt><dd>{new Date(action.record.retiredAt).toLocaleDateString()}</dd></div>}
        </dl>
        <button className="secondary-button" onClick={cancelAction}>Close</button>
      </>}
      {action.kind === 'retire' && <>
        <p className="muted">Retire {action.record.fleetNumber}? Active departures and weekly timetables must be reassigned first. Historical assignments will be preserved.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="line-danger-button" disabled={busy} onClick={() => void retire()}>{busy ? 'Retiring…' : 'Retire bus'}</button>
          <button className="secondary-button" disabled={busy} onClick={cancelAction}>Cancel</button>
        </div>
      </>}
    </section>}

    <section className="workspace-panel line-list" aria-label="Bus list" aria-busy={loading}>
      <form className="line-filters" onSubmit={submitSearch}>
        <label htmlFor="bus-search">Search buses<input id="bus-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Fleet number, registration or model" /></label>
        <button className="secondary-button">Search</button>
        <label htmlFor="bus-status">Status
          <select id="bus-status" value={query.status} onChange={event => setQuery(current => ({ ...current, status: event.target.value as Required<ListBusesQuery>['status'], page: 1 }))}>
            <option value="active">Active</option><option value="retired">Retired</option><option value="all">All</option>
          </select>
        </label>
        <label htmlFor="bus-availability-filter">Availability
          <select id="bus-availability-filter" value={query.available === undefined ? 'all' : String(query.available)} onChange={event => {
            const value = event.target.value;
            setQuery(current => ({ ...current, available: value === 'all' ? undefined : value === 'true', page: 1 }));
          }}>
            <option value="all">All</option><option value="true">Available</option><option value="false">Unavailable</option>
          </select>
        </label>
      </form>
      {loading ? <p className="muted" role="status">Loading buses…</p> : listError ? <div className="mt-4">
        <p className="form-error" role="alert">{listError}</p>
        <button className="secondary-button mt-3" onClick={refresh}>Try again</button>
      </div> : result && <>
        {result.items.length === 0 ? <p className="muted py-5">No buses match the current filters.</p> : <div className="line-table-wrap">
          <table className="line-table bus-table">
            <thead><tr><th scope="col">Fleet number</th><th scope="col">Seats</th><th scope="col">Registration / model</th><th scope="col">Availability</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{result.items.map(bus => <tr key={bus.id}>
              <td className="font-semibold text-slate-950">{bus.fleetNumber}</td>
              <td className="tabular-nums">{bus.seatCapacity}{bus.capacityLocked && <span className="block text-xs text-slate-500">Locked</span>}</td>
              <td className="line-table-description">{[bus.registrationNumber, bus.model].filter(Boolean).join(' · ') || '—'}</td>
              <td>{bus.status === 'active' ? <AvailabilityToggle available={bus.available} disabled={busy || action !== null}
                label={`Availability for ${bus.fleetNumber}`} onChange={available => void updateFields(bus.id, { available }, changed =>
                  `${changed.fleetNumber} is now ${changed.available ? 'available' : 'unavailable'}.`)} />
                : <span className="text-sm text-slate-600">{bus.available ? 'Available' : 'Unavailable'}</span>}</td>
              <td><span className={bus.status === 'active' ? 'line-status-active' : 'line-status-retired'}>{bus.status}</span></td>
              <td><div className="line-table-actions">
                <button aria-label={`View ${bus.fleetNumber}`} disabled={busy} onClick={() => void open('view', bus.id)}>View</button>
                {bus.status === 'active' && <>
                  <button aria-label={`Edit ${bus.fleetNumber}`} disabled={busy} onClick={() => void open('edit', bus.id)}>Edit</button>
                  <button aria-label={`Retire ${bus.fleetNumber}`} disabled={busy} onClick={() => void open('retire', bus.id)}>Retire</button>
                </>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
        <footer className="line-pagination">
          <span>{result.total} {result.total === 1 ? 'bus' : 'buses'} · Page {query.page} of {pages}</span>
          <div className="flex gap-2">
            <button className="secondary-button" disabled={query.page === 1} onClick={() => setQuery(current => ({ ...current, page: current.page - 1 }))}>Previous</button>
            <button className="secondary-button" disabled={query.page >= pages} onClick={() => setQuery(current => ({ ...current, page: current.page + 1 }))}>Next</button>
          </div>
        </footer>
      </>}
    </section>
  </section>;
}
