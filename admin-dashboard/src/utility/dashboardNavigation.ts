/** Defines dashboard destinations and resolves navigation against role and company permissions. */
import type { DashboardSession } from '../Models/AccountAccess';
import { canUseCompanies } from './accountAccess';

interface DashboardPage {
  path: string;
  label: string;
  summary?: string;
}

interface NavigationGroup {
  label: string;
  scope: 'shared' | 'dispatch' | 'company' | 'customer_service' | 'root';
  pages: DashboardPage[];
}

const navigation: NavigationGroup[] = [
  { label: 'Workspace', scope: 'shared', pages: [
    { path: '/', label: 'Overview' },
    { path: '/control-room', label: 'Control Room', summary: 'Run status and rides flagged for review.' },
  ] },
  { label: 'Dispatch', scope: 'dispatch', pages: [
    { path: '/lines', label: 'Lines' },
    { path: '/stops', label: 'Stops' },
    { path: '/routes', label: 'Routes' },
    { path: '/weekly-timetables', label: 'Weekly Timetables' },
    { path: '/buses', label: 'Buses' },
    { path: '/drivers', label: 'Drivers' },
    { path: '/sos-alerts', label: 'SOS Alerts' },
  ] },
  { label: 'Company', scope: 'company', pages: [
    { path: '/companies', label: 'Companies' },
    { path: '/rider-roster', label: 'Rider Roster' },
    { path: '/assignments', label: 'Assignments' },
    { path: '/off-peak-approvals', label: 'Off-Peak Approvals' },
    { path: '/company-runs', label: 'Company Runs', summary: 'Morning and evening runs and assigned stops.' },
    { path: '/ride-history', label: 'Ride History', summary: 'Company-covered boarding and drop-off history.' },
  ] },
  { label: 'Administration', scope: 'root', pages: [
    { path: '/users-and-roles', label: 'Users & Roles' },
    { path: '/audit-log', label: 'Audit Log' },
  ] },
  { label: 'Customer Service', scope: 'customer_service', pages: [
    { path: '/customer-service/riders', label: 'Riders' },
    { path: '/customer-service/bookings', label: 'Bookings' },
    { path: '/customer-service/ride-history', label: 'Ride History' },
    { path: '/customer-service/support-requests', label: 'Support Requests' },
  ] },
];

/** Resolves the current hash to a page, validates company scope, and calculates access and read-only flags. */
export function resolveDashboardNavigation(hash: string, session: DashboardSession, selectedCompanyId?: string) {
  const { access, dispatchAllowed, customerServiceAllowed } = session;
  const companyAllowed = canUseCompanies(access);
  const grants = { shared: true, dispatch: dispatchAllowed, company: companyAllowed, customer_service: customerServiceAllowed, root: access.roles.includes('root_admin') };
  const controlRoomAllowed = dispatchAllowed || companyAllowed;
  const groups = navigation.filter(group => grants[group.scope]).map(group => ({
    ...group, pages: group.pages.filter(page => page.path !== '/control-room' || controlRoomAllowed),
  }));
  const [path = '/', query] = (hash.slice(1) || '/').split('?');
  const riderDetail = /^\/customer-service\/riders\/([0-9a-f-]{36})$/i.exec(path);
  const rosterDetail = /^\/rider-roster\/([0-9a-f-]{36})$/i.exec(path);
  const assignmentDetail = /^\/assignments\/member\/([0-9a-f-]{36})$/i.exec(path);
  const pagePath = riderDetail ? '/customer-service/riders' : rosterDetail ? '/rider-roster' : assignmentDetail ? '/assignments' : path;
  const group = navigation.find(section => section.pages.some(page => page.path === pagePath));
  const page = group?.pages.find(item => item.path === pagePath);
  const requestedCompany = new URLSearchParams(query).get('company')?.toLowerCase();
  const controlRoom = path === '/control-room';
  const supportsCompany = (group?.scope === 'company' && path !== '/companies') || controlRoom;
  const companyScoped = supportsCompany && !access.companyAccess.all && (!controlRoom || !dispatchAllowed || requestedCompany !== undefined);
  const companyIds = companyAllowed ? access.companyAccess.companyIds : [];
  const companyId = requestedCompany ?? (supportsCompany && (!controlRoom || companyScoped || access.companyAccess.all)
    ? selectedCompanyId ?? (companyScoped ? companyIds[0] : undefined)
    : undefined);
  const invalidCompany = requestedCompany !== undefined && (
    !supportsCompany || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestedCompany)
    || (!access.companyAccess.all && !companyIds.includes(requestedCompany))
  );
  const denied = Boolean(group && (!grants[group.scope] || (controlRoom && !controlRoomAllowed) || invalidCompany || (companyScoped && !companyId)));
  return { groups, path, pagePath, page, riderId: riderDetail?.[1], membershipId:rosterDetail?.[1]??assignmentDetail?.[1], denied, companyId, readOnly: controlRoom && (companyScoped || !dispatchAllowed) };
}
