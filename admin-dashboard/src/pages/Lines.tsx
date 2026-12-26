/** Provides the dispatch workspace for creating, editing, viewing, and retiring lines. */
import { createLine, getLine, listLines, retireLine, updateLine } from '../ApiRequests/internal/lines';
import { LineForm } from '../components/LineForm';
import type { Line, ListLinesQuery } from '../Models/Line';
import { useRecordManagement } from '../utility/useRecordManagement';

const lineApi = { list: listLines, get: getLine, create: createLine, update: updateLine, retire: retireLine,
  label: (line: Line) => line.code };

/** Displays line filters, records, and management forms. */
export function Lines({ token }: { token: string }) {
  const { search, setSearch, query, setQuery, result, loading, listError, action, actionError, busy, notice,
    actionHeading, submitSearch, add, open, save, retire, cancelAction, refresh, pages } = useRecordManagement(token, lineApi);

  return <section aria-labelledby="lines-title">
    <div className="line-page-header">
      <h2 id="lines-title" className="dashboard-page-title">Lines</h2>
      <button className="primary-button" disabled={busy} onClick={add}>Add line</button>
    </div>
    {notice && <p className="form-notice" role="status">{notice}</p>}
    {actionError && !action && <p className="form-error mt-4" role="alert">{actionError}</p>}
    {action && <section className="workspace-panel" aria-labelledby="line-action-title">
      <h3 ref={actionHeading} tabIndex={-1} id="line-action-title" className="text-lg font-semibold">{action.kind === 'create' ? 'New line'
        : action.kind === 'edit' ? 'Edit line' : action.kind === 'retire' ? 'Retire line' : 'Line details'}</h3>
      {actionError && <p className="form-error mt-3" role="alert">{actionError}</p>}
      {(action.kind === 'create' || action.kind === 'edit') && <LineForm
        key={action.kind === 'create' ? 'create' : action.record.id}
        line={action.kind === 'edit' ? action.record : undefined} busy={busy} onSave={values => void save(values)} onCancel={cancelAction} />}
      {action.kind === 'view' && <>
        <dl className="line-details">
          <div><dt>Code</dt><dd>{action.record.code}</dd></div>
          <div><dt>Name</dt><dd>{action.record.name}</dd></div>
          <div><dt>Description</dt><dd>{action.record.description ?? '—'}</dd></div>
          <div><dt>Status</dt><dd className="capitalize">{action.record.status}</dd></div>
          {action.record.retiredAt && <div><dt>Retired on</dt><dd>{new Date(action.record.retiredAt).toLocaleDateString()}</dd></div>}
        </dl>
        <button className="secondary-button" onClick={cancelAction}>Close</button>
      </>}
      {action.kind === 'retire' && <>
        <p className="muted">Retire {action.record.code} · {action.record.name}? This removes it from future service selection and preserves its history.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="line-danger-button" disabled={busy} onClick={() => void retire()}>{busy ? 'Retiring…' : 'Retire line'}</button>
          <button className="secondary-button" disabled={busy} onClick={cancelAction}>Cancel</button>
        </div>
      </>}
    </section>}

    <section className="workspace-panel line-list" aria-label="Line list" aria-busy={loading}>
      <form className="line-filters" onSubmit={submitSearch}>
        <label htmlFor="line-search">Search lines<input id="line-search" type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Code or name" /></label>
        <button className="secondary-button">Search</button>
        <label htmlFor="line-status">Status
          <select id="line-status" value={query.status} onChange={e => setQuery(current => ({ ...current, status: e.target.value as Required<ListLinesQuery>['status'], page: 1 }))}>
            <option value="active">Active</option><option value="retired">Retired</option><option value="all">All</option>
          </select>
        </label>
      </form>
      {loading ? <p className="muted" role="status">Loading lines…</p> : listError ? <div className="mt-4">
        <p className="form-error" role="alert">{listError}</p>
        <button className="secondary-button mt-3" onClick={refresh}>Try again</button>
      </div> : result && <>
        {result.items.length === 0 ? <p className="muted py-5">No lines match the current filters.</p> : <div className="line-table-wrap">
          <table className="line-table">
            <thead><tr><th scope="col">Code</th><th scope="col">Name</th><th scope="col">Description</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{result.items.map(line => <tr key={line.id}>
              <td className="font-semibold text-slate-950">{line.code}</td><td>{line.name}</td>
              <td className="line-table-description">{line.description ?? '—'}</td>
              <td><span className={line.status === 'active' ? 'line-status-active' : 'line-status-retired'}>{line.status}</span></td>
              <td><div className="line-table-actions">
                <button aria-label={`View ${line.code}`} disabled={busy} onClick={() => void open('view', line.id)}>View</button>
                {line.status === 'active' && <>
                  <button aria-label={`Edit ${line.code}`} disabled={busy} onClick={() => void open('edit', line.id)}>Edit</button>
                  <button aria-label={`Retire ${line.code}`} disabled={busy} onClick={() => void open('retire', line.id)}>Retire</button>
                </>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
        <footer className="line-pagination">
          <span>{result.total} {result.total === 1 ? 'line' : 'lines'} · Page {query.page} of {pages}</span>
          <div className="flex gap-2">
            <button className="secondary-button" disabled={query.page === 1} onClick={() => setQuery(current => ({ ...current, page: current.page - 1 }))}>Previous</button>
            <button className="secondary-button" disabled={query.page >= pages} onClick={() => setQuery(current => ({ ...current, page: current.page + 1 }))}>Next</button>
          </div>
        </footer>
      </>}
    </section>
  </section>;
}
