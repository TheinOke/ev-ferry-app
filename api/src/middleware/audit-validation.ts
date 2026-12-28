import type { RequestHandler } from 'express';
import type { AuditOperation, ListAuditEventsQuery } from '../models/audit.js';
import { parseCollectionQuery } from './collection-query.js';
import { uuidPattern } from '../utils/access-token.js';

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
export const validateAuditQuery: RequestHandler = (request,response,next) => {
  const query = request.query;
  const paging = parseCollectionQuery(query);
  const { resource, operation, actorId, from, to } = query;
  if (!paging || Object.keys(query).some(key => !['search','resource','operation','actorId','from','to','page','pageSize'].includes(key))
      || (resource !== undefined && (typeof resource !== 'string' || !resource.trim() || resource.includes('\0')))
      || (operation !== undefined && (typeof operation !== 'string' || !['INSERT','UPDATE','DELETE'].includes(operation)))
      || (actorId !== undefined && (typeof actorId !== 'string' || !uuidPattern.test(actorId)))
      || (from !== undefined && !isCalendarDate(from)) || (to !== undefined && !isCalendarDate(to))
      || (typeof from === 'string' && typeof to === 'string' && from > to)) {
    response.status(400).json({error:'Invalid audit filters or date range'}); return;
  }
  const normalized: ListAuditEventsQuery = { search:paging.search,page:paging.page,pageSize:paging.pageSize,
    resource:typeof resource==='string'?resource.trim():undefined,operation:operation as AuditOperation|undefined,
    actorId:typeof actorId==='string'?actorId:undefined,from:typeof from==='string'?from:undefined,to:typeof to==='string'?to:undefined };
  response.locals.auditQuery = normalized;
  next();
};
export const validateAuditId: RequestHandler = (request,response,next) => {
  const id=request.params.auditId;
  if(typeof id!=='string'||!uuidPattern.test(id)){response.status(400).json({error:'Audit event ID must be a UUID'});return;}
  response.locals.auditId=id;
  next();
};
