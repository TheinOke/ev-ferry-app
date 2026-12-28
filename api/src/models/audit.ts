export type AuditOperation = 'INSERT' | 'UPDATE' | 'DELETE';
export interface AuditEvent {
  id: string;
  actorAccountId: string;
  actorName: string | null;
  resource: string;
  operation: string;
  recordId: string;
  occurredAt: string;
}
export interface ListAuditEventsQuery {
  search?: string;
  resource?: string;
  operation?: AuditOperation;
  actorId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}
export interface AuditEventListResponse {
  items: AuditEvent[];
  page: number;
  pageSize: number;
  total: number;
}
