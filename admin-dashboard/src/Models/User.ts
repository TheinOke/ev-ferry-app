export type StaffRole = 'root_admin' | 'dispatcher' | 'company_hr' | 'rider_support';
export type UserRole = StaffRole | 'driver' | 'rider';
export type UserStatus = 'active' | 'inactive' | 'retired';

export interface User {
  id: string;
  fullName: string;
  phone: string | null;
  phoneVerified: boolean;
  roles: UserRole[];
  staffRoles: StaffRole[];
  companyAccess: { all: boolean; companies: Array<{ id: string; name: string }> };
  status: UserStatus;
  driverId: string | null;
  riderId: string | null;
  createdAt: string;
  disabledAt: string | null;
  retiredAt: string | null;
  self: boolean;
  deactivationLocked: boolean;
  phoneChangeLocked: boolean;
  rootRemovalLocked: boolean;
}

export interface RoleDefinition {
  role: UserRole;
  name: string;
  description: string;
  assignable: boolean;
}
export interface RoleListResponse { items: RoleDefinition[] }

export interface ListUsersQuery {
  search?: string;
  role?: UserRole;
  companyId?: string;
  status?: UserStatus | 'all';
  page?: number;
  pageSize?: number;
}
export interface UserListResponse { items: User[]; page: number; pageSize: number; total: number }

export interface UpdateUserAccessRequest {
  staffRoles: StaffRole[];
  companyIds: string[];
}
export interface CreateUserRequest extends UpdateUserAccessRequest {
  fullName: string;
  phone: string;
}
export interface UpdateUserRequest { fullName: string }
export interface ChangeUserPhoneRequest { phone: string }
export interface UpdateUserStatusRequest { status: 'active' | 'inactive' }
