/** Defines transport line records, filtering, pagination, and mutation payloads. */
/** Identifies whether a line record is active or retired. */
export type LineStatus = 'active' | 'retired';

/** Represents a line record returned by the API. */
export interface Line {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: LineStatus;
  retiredAt: string | null;
}

/** Defines filters and pagination for the line list. */
export interface ListLinesQuery {
  search?: string;
  status?: LineStatus | 'all';
  page?: number;
  pageSize?: number;
}

/** Contains a page of line records and pagination metadata. */
export interface LineListResponse {
  items: Line[];
  page: number;
  pageSize: number;
  total: number;
}

/** Defines the fields submitted when creating a line. */
export interface CreateLineRequest {
  code: string;
  name: string;
  description?: string | null;
}

/** Defines the fields accepted when updating a line. */
export type UpdateLineRequest = Partial<CreateLineRequest>;
