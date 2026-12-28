/** Renders the signed-in workspace, navigation, company scope, and page destinations. */
import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { getCompanies } from '../ApiRequests/internal/auth';
import { getApiHealth } from '../ApiRequests/internal/health';
import { DashboardNavigation } from '../components/DashboardNavigation';
import { MapPreview } from '../components/MapPreview';
import type { DashboardSession } from '../Models/AccountAccess';
import type { ApiHealthStatus } from '../Models/ApiHealth';
import type { Company } from '../Models/Company';
import { canUseCompanies, getAuthErrorMessage } from '../utility/accountAccess';
import { apiHealthLabel } from '../utility/apiHealthLabel';
import { resolveDashboardNavigation } from '../utility/dashboardNavigation';
import { Companies } from './Companies';
import { AuditLog } from './AuditLog';
import { CompanyManagement } from './CompanyManagement';
import { Lines } from './Lines';
import { Stops } from './Stops';
import { Buses } from './Buses';
import { Drivers } from './Drivers';
import { Routes } from './Routes';
import { WeeklyTimetables } from './WeeklyTimetables';
const UsersAndRoles = lazy(() => import('./UsersAndRoles').then(module => ({ default: module.UsersAndRoles })));
const RegularRiders = lazy(() => import('./RegularRiders').then(module => ({ default: module.RegularRiders })));
const CompanyRiderRoster = lazy(() => import('./CompanyRiderRoster').then(module => ({default:module.CompanyRiderRoster})));
const FerryAssignments = lazy(() => import('./FerryAssignments').then(module => ({default:module.FerryAssignments})));

const roleLabels: Record<string, string> = { root_admin: 'Root administrator', dispatcher: 'Dispatcher', company_hr: 'Company HR', rider_support: 'Rider Support' };

/** Subscribes to browser hash changes and returns a cleanup function. */
function subscribeToHash(callback: () => void) {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

/** Displays API connection status and the map preview for users with dispatch access. */
function Overview({ session }: { session: DashboardSession }) {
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
    <>
      <h2 className="dashboard-page-title">Overview</h2>
      <p className="muted" role="status">{apiHealthLabel[health]}</p>
      {session.dispatchAllowed && <section className="workspace-panel" aria-labelledby="dispatch-title">
        <h2 id="dispatch-title">Dispatch</h2>
        <MapPreview />
      </section>}
      {session.customerServiceAllowed && <section className="workspace-panel" aria-labelledby="customer-service-title">
        <h2 id="customer-service-title">Customer Service</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {resolveDashboardNavigation('#/', session).groups.find(group => group.scope === 'customer_service')?.pages.map(page => (
            <li key={page.path} className="rounded-lg border border-slate-200 p-4">
              <a className="dashboard-return" href={'#' + page.path}>{page.label}</a>
              <p className="muted">{page.path === '/customer-service/riders' ? 'Manage regular riders' : 'Coming later'}</p>
            </li>
          ))}
        </ul>
      </section>}
    </>
  );
}

/** Selects the component for the resolved route or displays the relevant access or placeholder view. */
function DashboardDestination({ route, session, companyName, onSessionRevoked }: {
  route: ReturnType<typeof resolveDashboardNavigation>;
  session: DashboardSession;
  companyName?: string;
  onSessionRevoked: (message: string) => void;
}) {
  if (route.denied || !route.page) return <section className="workspace-panel dashboard-destination">
    <h2>{route.denied ? 'Access denied' : 'Page not found'}</h2>
    <p className="muted">{route.denied ? 'This page is outside your role or company access.' : 'This dashboard page does not exist.'}</p>
    <a className="dashboard-return" href="#/">Return to Overview</a>
  </section>;

  if (route.path === '/') return <Overview session={session} />;
  if (route.pagePath === '/customer-service/riders') return <Suspense fallback={<p className="muted" role="status">Loading Riders…</p>}>
    <RegularRiders token={session.token} riderId={route.riderId}/>
  </Suspense>;
  if (route.path === '/audit-log') return <AuditLog token={session.token} />;
  if (route.path === '/lines') return <Lines token={session.token} />;
  if (route.path === '/stops') return <Stops token={session.token} />;
  if (route.path === '/buses') return <Buses token={session.token} />;
  if (route.path === '/drivers') return <Drivers token={session.token} />;
  if (route.path === '/routes') return <Routes token={session.token} />;
  if (route.path === '/weekly-timetables') return <WeeklyTimetables token={session.token} />;
  if (route.path === '/users-and-roles') return <Suspense fallback={<p className="muted" role="status">Loading Users &amp; Roles…</p>}>
    <UsersAndRoles key={window.location.hash} token={session.token} onSessionRevoked={onSessionRevoked}
      initialCompanyId={new URLSearchParams(window.location.hash.split('?')[1]).get('companyId') ?? undefined} />
  </Suspense>;

  return <section className="workspace-panel dashboard-destination">
    <h2>{route.page.label}</h2>
    {route.readOnly && <p className="muted">Read-only. Limited to runs and rides related to your company.</p>}
    {!route.readOnly && route.page.summary && <p className="muted">{route.page.summary}</p>}
    {companyName && <p className="muted">Company <strong>{companyName}</strong> · <a className="underline" href="#/companies">Change company</a></p>}
    <p className="dashboard-placeholder">{route.path.startsWith('/customer-service/') ? 'This Customer Service module is coming later.' : 'This page is a placeholder.'}</p>
  </section>;
}

/** Renders the dashboard shell and maintains the authorized company selection. */
export function Dashboard({ session, onSignOut, onSessionRevoked }: {
  session: DashboardSession; onSignOut: () => void; onSessionRevoked: (message: string) => void;
}) {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const [directory, setDirectory] = useState<{ companies: Company[] | null; error: string }>({ companies: null, error: '' });
  const [selection, setSelection] = useState('');
  const [retry, setRetry] = useState(0);
  const refreshDirectory = useCallback(() => setRetry(current => current + 1), []);
  const companyAllowed = canUseCompanies(session.access);
  const { all, companyIds } = session.access.companyAccess;

  useEffect(() => {
    if (!canUseCompanies(session.access)) return;
    let active = true;
    void getCompanies(session.token).then(({ companies }) => {
      if (active) setDirectory({ companies, error: '' });
    }).catch(error => {
      if (active) setDirectory({ companies: null, error: getAuthErrorMessage(error) });
    });
    return () => { active = false; };
  }, [session.access, session.token, retry]);

  const companies = directory.companies?.filter(company => companyAllowed && (all || companyIds.includes(company.id))) ?? null;
  const selectedId = companies?.some(company => company.id === selection) ? selection : (all ? '' : companies?.[0]?.id ?? '');
  const route = resolveDashboardNavigation(hash, session, selectedId || undefined);
  const routeCompany = companies?.find(company => company.id === route.companyId);
  if (route.companyId && companies && !routeCompany && !(all && ['/rider-roster','/assignments'].includes(route.pagePath))) route.denied = true;

  return (
    <main className="workspace dashboard-shell">
      <header className="workspace-header">
        <div>
          <h1>EV Ferry Admin Dashboard</h1>
          <p className="muted">{session.access.roles.map(role => roleLabels[role] ?? role).join(' · ')}</p>
        </div>
        <button className="secondary-button" onClick={onSignOut}>Sign out</button>
      </header>
      <div className="dashboard-layout">
        <DashboardNavigation groups={route.groups} path={route.denied ? '' : route.pagePath} />
        <div className="dashboard-content">
          {route.path === '/companies' && !route.denied ? <>
            {session.access.roles.includes('root_admin') && <CompanyManagement token={session.token} onDirectoryChanged={refreshDirectory} />}
            <Companies companies={companies} allCompanies={all} heading={all ? 'Company workspace' : 'Companies'}
            selectedId={selectedId} error={directory.error} onSelect={setSelection} onRetry={() => {
              setDirectory({ companies: null, error: '' });
              setRetry(current => current + 1);
            }} /></> : route.pagePath==='/rider-roster'&&!route.denied ? <Suspense fallback={<p className="muted">Loading Rider Roster…</p>}>
              <CompanyRiderRoster token={session.token} companyId={route.companyId} membershipId={route.membershipId} companies={companies} root={all} directoryError={directory.error}/>
            </Suspense> : route.pagePath==='/assignments'&&!route.denied ? <Suspense fallback={<p className="muted">Loading Ferry Assignments…</p>}>
              <FerryAssignments token={session.token} companyId={route.companyId} membershipId={route.membershipId} companies={companies} root={all} directoryError={directory.error}
                serviceDate={new URLSearchParams(hash.split('?')[1]).get('serviceDate')??undefined}
                initialKind={new URLSearchParams(hash.split('?')[1]).get('kind')==='morning'?'morning':new URLSearchParams(hash.split('?')[1]).get('kind')==='evening'?'evening':undefined}/>
            </Suspense> : <DashboardDestination route={route} session={session} companyName={routeCompany?.name} onSessionRevoked={onSessionRevoked} />}
        </div>
      </div>
    </main>
  );
}
