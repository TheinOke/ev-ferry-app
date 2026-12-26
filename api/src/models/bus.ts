export type BusStatus = 'active' | 'retired';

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

export interface BusIdParams { busId: string; }

export interface ListBusesQuery {
  search?: string;
  status?: BusStatus | 'all';
  available?: boolean;
  page?: number;
  pageSize?: number;
}

export interface BusListResponse {
  items: Bus[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CreateBusRequest {
  fleetNumber: string;
  seatCapacity: number;
  registrationNumber?: string | null;
  model?: string | null;
  available?: boolean;
}

export type UpdateBusRequest = Partial<CreateBusRequest>;
