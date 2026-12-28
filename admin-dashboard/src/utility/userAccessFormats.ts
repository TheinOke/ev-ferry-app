import type { RoleDefinition, User, UserRole } from '../Models/User';

const fallbackRoleNames: Record<UserRole, string> = {
  root_admin: 'Root administrator', dispatcher: 'Dispatcher', company_hr: 'Company HR', rider_support: 'Rider Support', driver: 'Driver', rider: 'Rider',
};
export function roleName(role: UserRole, definitions: RoleDefinition[]) {
  return definitions.find(definition => definition.role === role)?.name ?? fallbackRoleNames[role];
}
export function sameValues(a: string[], b: string[]) {
  return a.length === b.length && a.every(value => b.includes(value));
}
export function deactivationReason(user: User) {
  if (user.self) return 'You cannot deactivate your own Root account.';
  if (user.rootRemovalLocked) return 'At least one active Root account must remain.';
  if (user.deactivationLocked) {
    if (user.driverId && user.riderId) return 'Reassign active driver departures and timetables, and resolve active rider bookings or rides first.';
    if (user.driverId) return 'Reassign active departures and weekly timetables first.';
    if (user.riderId) return 'Resolve active bookings and rides first.';
    return 'Resolve active account dependencies first.';
  }
  return '';
}
export function companyAccessText(user: User) {
  const names = user.companyAccess.companies.map(company => company.name);
  if (user.companyAccess.all) return ['All companies', ...(names.length ? ['HR: ' + names.join(', ')] : [])];
  return names.length ? names : ['—'];
}
