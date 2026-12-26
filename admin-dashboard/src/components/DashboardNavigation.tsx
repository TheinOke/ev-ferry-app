/** Provides responsive dashboard navigation for the permitted page groups. */
import type { resolveDashboardNavigation } from '../utility/dashboardNavigation';

type DashboardNavigationProps = Pick<ReturnType<typeof resolveDashboardNavigation>, 'groups' | 'path'>;

/** Renders a compact select on small screens and grouped navigation links on larger screens. */
export function DashboardNavigation({ groups, path }: DashboardNavigationProps) {
  const activePath = groups.some(group => group.pages.some(page => page.path === path)) ? path : '';

  return (
    <nav className="dashboard-nav" aria-label="Dashboard navigation">
      <label className="dashboard-nav-select" htmlFor="dashboard-destination">Go to
        <select id="dashboard-destination" value={activePath} onChange={event => { window.location.hash = event.target.value; }}>
          {!activePath && <option value="" disabled>Choose a page</option>}
          {groups.map(group => <optgroup label={group.label} key={group.label}>
            {group.pages.map(page => <option key={page.path} value={page.path}>{page.label}</option>)}
          </optgroup>)}
        </select>
      </label>
      <div className="dashboard-nav-links">
        {groups.map(group => <section key={group.label} aria-label={group.label}>
          <h2>{group.label}</h2>
          <ul>{group.pages.map(page => <li key={page.path}>
            <a href={`#${page.path}`} aria-current={path === page.path ? 'page' : undefined}>{page.label}</a>
          </li>)}</ul>
        </section>)}
      </div>
    </nav>
  );
}
