import { useEffect, useState } from 'react';
import { getApiHealth } from '../ApiRequests/internal/health';
import { CompanyAccessPanel } from '../components/CompanyAccessPanel';
import { MapPreview } from '../components/MapPreview';
import type { DashboardSession } from '../Models/AccountAccess';
import type { ApiHealthStatus } from '../Models/ApiHealth';
import { canUseCompanies } from '../utility/accountAccess';
import { apiHealthLabel } from '../utility/apiHealthLabel';

const roleLabels: Record<string, string> = { root_admin: 'Root administrator', dispatcher: 'Dispatcher', company_hr: 'Company HR' };

export function Dashboard({ session, onSignOut }: { session: DashboardSession; onSignOut: () => void }) {
  const [health, setHealth] = useState<ApiHealthStatus>('checking');

  useEffect(() => {
    const request = new AbortController();
    void getApiHealth(request.signal)
      .then((status) => setHealth(status))
      .catch(() => {
        if (!request.signal.aborted) setHealth('unavailable');
      });
    return () => request.abort();
  }, []);

  return (
    <main className="workspace">
      <header className="workspace-header">
        <div>
          <h1>EV Ferry Admin Dashboard</h1>
          <p className="muted">{session.access.roles.map(role => roleLabels[role] ?? role).join(' · ')}</p>
        </div>
        <button className="secondary-button" onClick={onSignOut}>Sign out</button>
      </header>
      <p className="muted workspace-status" role="status">{apiHealthLabel[health]}</p>
      {session.dispatchAllowed && <section className="workspace-panel" aria-labelledby="dispatch-title">
        <h2 id="dispatch-title">Dispatch</h2>
        <MapPreview />
      </section>}
      {canUseCompanies(session.access) && <CompanyAccessPanel session={session} />}
    </main>
  );
}
