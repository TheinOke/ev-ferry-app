import { useState, type FormEvent } from 'react';
import { checkCompanyAccess } from '../ApiRequests/internal/auth';
import type { DashboardSession } from '../Models/AccountAccess';
import { getAuthErrorMessage } from '../utility/accountAccess';

export function CompanyAccessPanel({ session }: { session: DashboardSession }) {
  const { all, companyIds } = session.access.companyAccess;
  const [selection, setSelection] = useState('');
  const [confirmed, setConfirmed] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const companyId = all || companyIds.includes(selection) ? selection : (companyIds[0] ?? '');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setConfirmed('');
    setError('');
    setBusy(true);
    try {
      const result = await checkCompanyAccess(session.token, companyId.trim());
      setConfirmed(result.companyId);
    } catch (failure) {
      setError(getAuthErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="workspace-panel" aria-labelledby="company-title">
      <h2 id="company-title">Company access</h2>
      <p className="muted">{all ? 'Your role grants access across companies.' : 'Your access is limited to your assigned companies.'}</p>
      <form className="company-form" onSubmit={submit} aria-busy={busy}>
        <label htmlFor="company-id">{all ? 'Company UUID' : 'Assigned company'}
          {all ? <input id="company-id" value={companyId} onChange={event => setSelection(event.target.value)} required disabled={busy} /> : (
            <select id="company-id" value={companyId} onChange={event => setSelection(event.target.value)} disabled={busy}>
              {companyIds.map(id => <option key={id} value={id}>{id}</option>)}
            </select>
          )}
        </label>
        <button className="primary-button" disabled={busy || !companyId.trim()}>{busy ? 'Checking…' : 'Check access'}</button>
      </form>
      {confirmed && confirmed === companyId.trim().toLowerCase() && <p className="form-notice" role="status">Company access confirmed.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}
