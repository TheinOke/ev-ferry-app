/** Defines stop records, filtering, pagination, and stop mutation payloads. */
/** Identifies whether a stop record is active or retired. */
export type StopStatus = 'active' | 'retired';

/** Represents a stop record returned by the API. */
export interface Stop {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  locationLocked: boolean;
  address: string | null;
  landmark: string | null;
  status: StopStatus;
  retiredAt: string | null;
}

/** Defines filters and pagination for the stop list. */
export interface ListStopsQuery {
  search?: string;
  status?: StopStatus | 'all';
  page?: number;
  pageSize?: number;
}

/** Contains a page of stop records and pagination metadata. */
export interface StopListResponse {
  items: Stop[];
  page: number;
  pageSize: number;
  total: number;
}

/** Defines the fields submitted when creating a stop. */
export interface CreateStopRequest {
  name: string;
  latitude: number;
  longitude: number;
  address?: string | null;
  landmark?: string | null;
}

/** Defines the fields accepted when updating a stop. */
export type UpdateStopRequest = Partial<CreateStopRequest>;
