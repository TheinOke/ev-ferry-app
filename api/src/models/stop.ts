export type StopStatus = 'active' | 'retired';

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

export interface StopIdParams { stopId: string; }

export interface ListStopsQuery {
  search?: string;
  status?: StopStatus | 'all';
  page?: number;
  pageSize?: number;
}

export interface StopListResponse {
  items: Stop[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CreateStopRequest {
  name: string;
  latitude: number;
  longitude: number;
  address?: string | null;
  landmark?: string | null;
}

export type UpdateStopRequest = Partial<CreateStopRequest>;
