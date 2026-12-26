export type DriverStatus = 'active' | 'retired';

export interface Driver {
  id: string;
  accountId: string;
  fullName: string;
  phone: string | null;
  licenseNumber: string | null;
  available: boolean;
  retirementLocked: boolean;
  runningAssignmentLocked: boolean;
  phoneChangeAllowed: boolean;
  status: DriverStatus;
  retiredAt: string | null;
}

export interface DriverIdParams { driverId: string; }

export interface ListDriversQuery {
  search?: string;
  status?: DriverStatus | 'all';
  available?: boolean;
  page?: number;
  pageSize?: number;
}

export interface DriverListResponse {
  items: Driver[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CreateDriverRequest {
  fullName: string;
  phone: string;
  licenseNumber?: string | null;
  available?: boolean;
}

export type UpdateDriverRequest = Partial<Omit<CreateDriverRequest, 'phone'>>;

export interface ChangeDriverPhoneRequest { phone: string; }
