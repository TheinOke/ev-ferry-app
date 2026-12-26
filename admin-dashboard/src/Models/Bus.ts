/** Defines bus records, list filters, pagination, and bus mutation payloads. */
/** Identifies whether a bus record is active or retired. */
export type BusStatus = 'active' | 'retired';

/** Represents a bus record returned by the API. */
export interface Bus {
  id: string;
  fleetNumber: string;
  seatCapacity: number;
  capacityLocked: boolean;
  registrationNumber: string | null;
  model: string | null;
  available: boolean;
  status: BusStatus;
  retiredAt: string | null;
}

/** Defines filters and pagination for the bus list. */
export interface ListBusesQuery {
  search?: string;
  status?: BusStatus | 'all';
  available?: boolean;
  page?: number;
  pageSize?: number;
}

/** Contains a page of bus records and pagination metadata. */
export interface BusListResponse {
  items: Bus[];
  page: number;
  pageSize: number;
  total: number;
}

/** Defines the fields submitted when creating a bus. */
export interface CreateBusRequest {
  fleetNumber: string;
  seatCapacity: number;
  registrationNumber?: string | null;
  model?: string | null;
  available?: boolean;
}

/** Defines the fields accepted when updating a bus. */
export type UpdateBusRequest = Partial<CreateBusRequest>;
