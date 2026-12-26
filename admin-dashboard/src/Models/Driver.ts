/** Defines driver records, list filters, pagination, and driver mutation payloads. */
/** Identifies whether a driver record is active or retired. */
export type DriverStatus = 'active' | 'retired';

/** Represents a driver record returned by the API. */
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

/** Defines filters and pagination for the driver list. */
export interface ListDriversQuery {
  search?: string;
  status?: DriverStatus | 'all';
  available?: boolean;
  page?: number;
  pageSize?: number;
}

/** Contains a page of driver records and pagination metadata. */
export interface DriverListResponse {
  items: Driver[];
  page: number;
  pageSize: number;
  total: number;
}

/** Defines the fields submitted when creating a driver. */
export interface CreateDriverRequest {
  fullName: string;
  phone: string;
  licenseNumber?: string | null;
  available?: boolean;
}

/** Defines the fields accepted when updating a driver. */
export type UpdateDriverRequest = Partial<Omit<CreateDriverRequest, 'phone'>>;

/** Defines the replacement registered phone number for a driver. */
export interface ChangeDriverPhoneRequest { phone: string; }
