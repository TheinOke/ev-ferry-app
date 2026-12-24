export type LineStatus = 'active' | 'retired';

export interface Line {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: LineStatus;
  retiredAt: string | null;
}

export interface LineIdParams { lineId: string; }

export interface ListLinesQuery {
  search?: string;
  status?: LineStatus | 'all';
  page?: number;
  pageSize?: number;
}

export interface LineListResponse {
  items: Line[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CreateLineRequest {
  code: string;
  name: string;
  description?: string | null;
}

export type UpdateLineRequest = Partial<CreateLineRequest>;
