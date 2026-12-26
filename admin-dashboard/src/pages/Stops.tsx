/** Provides stop management including geographic coordinates and location protection. */
import { createStop, getStop, listStops, retireStop, updateStop } from '../ApiRequests/internal/stops';
import { StopForm } from '../components/StopForm';
import { StopLocationMap } from '../components/StopLocationMap';
import type { Stop, ListStopsQuery } from '../Models/Stop';
import { useRecordManagement } from '../utility/useRecordManagement';

const stopApi = { list: listStops, get: getStop, create: createStop, update: updateStop, retire: retireStop,
  label: (stop: Stop) => stop.name };

/** Formats a stop latitude and longitude to six decimal places. */
function coordinates(stop: Stop) { return `${stop.latitude.toFixed(6)}, ${stop.longitude.toFixed(6)}`; }

/** Displays stop records, location details, and management actions. */
export function Stops({ token }: { token: string }) {
  const { search, setSearch, query, setQuery, result, loading, listError, action, actionError, busy, notice,
    actionHeading, submitSearch, add, open, save, retire, cancelAction, refresh, pages } = useRecordManagement(token, stopApi);

  return <section aria-labelledby="stops-title">
    <div className="line-page-header">
      <h2 id="stops-title" className="dashboard-page-title">Stops</h2>
      <button className="primary-button" disabled={busy} onClick={add}>Add stop</button>
    </div>
    {notice && <p className="form-notice" role="status">{notice}</p>}
    {actionError && !action && <p className="form-error mt-4" role="alert">{actionError}</p>}
    {action && <section className="workspace-panel" aria-labelledby="stop-action-title">
      <h3 ref={actionHeading} tabIndex={-1} id="stop-action-title" className="text-lg font-semibold">{action.kind === 'create' ? 'New stop'
        : action.kind === 'edit' ? 'Edit stop' : action.kind === 'retire' ? 'Retire stop' : 'Stop details'}</h3>
      {actionError && <p className="form-error mt-3" role="alert">{actionError}</p>}
      {(action.kind === 'create' || action.kind === 'edit') && <StopForm
        key={action.kind === 'create' ? 'create' : action.record.id} stop={action.kind === 'edit' ? action.record : undefined}
        busy={busy} onSave={values => void save(values)} onCancel={cancelAction} />}
      {action.kind === 'view' && <>
        <dl className="line-details">
          <div><dt>Name</dt><dd>{action.record.name}</dd></div>
          <div><dt>Coordinates</dt><dd className="tabular-nums">{coordinates(action.record)}</dd></div>
          <div><dt>Address</dt><dd>{action.record.address ?? '—'}</dd></div>
          <div><dt>Nearby landmark</dt><dd>{action.record.landmark ?? '—'}</dd></div>
          <div><dt>Status</dt><dd className="capitalize">{action.record.status}</dd></div>
          <div><dt>Location</dt><dd>{action.record.locationLocked ? 'Protected' : 'Editable while active'}</dd></div>
          {action.record.retiredAt && <div><dt>Retired on</dt><dd>{new Date(action.record.retiredAt).toLocaleDateString()}</dd></div>}
        </dl>
        <StopLocationMap key={action.record.id} position={action.record} disabled />
        <button className="secondary-button mt-4" onClick={cancelAction}>Close</button>
      </>}
      {action.kind === 'retire' && <>
        <p className="muted">Retire {action.record.name}? It will be removed from new selections and its history will be preserved.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="line-danger-button" disabled={busy} onClick={() => void retire()}>{busy ? 'Retiring…' : 'Retire stop'}</button>
          <button className="secondary-button" disabled={busy} onClick={cancelAction}>Cancel</button>
        </div>
      </>}
    </section>}

    <section className="workspace-panel line-list" aria-label="Stop list" aria-busy={loading}>
      <form className="line-filters" onSubmit={submitSearch}>
        <label htmlFor="stop-search">Search stops<input id="stop-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, address or landmark" /></label>
        <button className="secondary-button">Search</button>
        <label htmlFor="stop-status">Status
          <select id="stop-status" value={query.status} onChange={e => setQuery(current => ({ ...current, status: e.target.value as Required<ListStopsQuery>['status'], page: 1 }))}>
            <option value="active">Active</option><option value="retired">Retired</option><option value="all">All</option>
          </select>
        </label>
      </form>
      {loading ? <p className="muted" role="status">Loading stops…</p> : listError ? <div className="mt-4">
        <p className="form-error" role="alert">{listError}</p>
        <button className="secondary-button mt-3" onClick={refresh}>Try again</button>
      </div> : result && <>
        {result.items.length === 0 ? <p className="muted py-5">No stops match the current filters.</p> : <div className="line-table-wrap">
          <table className="line-table">
            <thead><tr><th scope="col">Name</th><th scope="col">Coordinates</th><th scope="col">Address / landmark</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{result.items.map(stop => <tr key={stop.id}>
              <td className="font-semibold text-slate-950">{stop.name}</td>
              <td className="whitespace-nowrap tabular-nums">{coordinates(stop)}</td>
              <td className="line-table-description">{[stop.address, stop.landmark].filter(Boolean).join(' · ') || '—'}</td>
              <td><span className={stop.status === 'active' ? 'line-status-active' : 'line-status-retired'}>{stop.status}</span></td>
              <td><div className="line-table-actions">
                <button aria-label={`View ${stop.name}`} disabled={busy} onClick={() => void open('view', stop.id)}>View</button>
                {stop.status === 'active' && <>
                  <button aria-label={`Edit ${stop.name}`} disabled={busy} onClick={() => void open('edit', stop.id)}>Edit</button>
                  <button aria-label={`Retire ${stop.name}`} disabled={busy} onClick={() => void open('retire', stop.id)}>Retire</button>
                </>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
        <footer className="line-pagination">
          <span>{result.total} {result.total === 1 ? 'stop' : 'stops'} · Page {query.page} of {pages}</span>
          <div className="flex gap-2">
            <button className="secondary-button" disabled={query.page === 1} onClick={() => setQuery(current => ({ ...current, page: current.page - 1 }))}>Previous</button>
            <button className="secondary-button" disabled={query.page >= pages} onClick={() => setQuery(current => ({ ...current, page: current.page + 1 }))}>Next</button>
          </div>
        </footer>
      </>}
    </section>
  </section>;
}
