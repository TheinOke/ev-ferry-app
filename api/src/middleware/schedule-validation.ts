import { json, type RequestHandler } from 'express';
import type { DepartureQuery, ScheduleQuery } from '../models/schedule.js';
import { uuidPattern } from '../utils/access-token.js';
import { parseCollectionQuery } from './collection-query.js';

const parseJson = json({ limit: '64kb' });
const types = ['morning', 'evening', 'off_peak'];
const statuses = ['draft', 'published', 'running', 'completed', 'cancelled', 'all'];
const uuid = (value: unknown): value is string => typeof value === 'string' && uuidPattern.test(value);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && !value.includes('\0');
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
const date = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !value.startsWith('0000') && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const time = (value: unknown): value is string => typeof value === 'string' && /^(?:[0-3]\d|4[0-7]):[0-5]\d(?::[0-5]\d)?$/.test(value);
const clockTime = (value: unknown): value is string => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);
const normalizedClockTime = (value: string) => value.length === 5 ? value + ':00' : value;
function fail(message: string): never { throw new Error(message); }
function routeStops(value: unknown) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 500
    || value.some(s => !object(s) || !keys(s, ['stopId','position']) || !uuid(s.stopId) || !Number.isInteger(s.position))) fail('Provide at least two ordered stops');
  const ordered = [...value].sort((a,b) => a.position-b.position);
  if (ordered.some((s,i) => s.position !== i+1)) fail('Stop positions must be consecutive from 1');
  return ordered;
}
function stopTimes(value: unknown) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 500 || value.some(t => !object(t) ||
    !keys(t,['routeStopId','scheduledTime']) || !uuid(t.routeStopId) || !time(t.scheduledTime))
    || new Set(value.map(t => t.routeStopId)).size !== value.length) fail('Provide unique route stop IDs and scheduled times (HH:mm or HH:mm:ss, 00–47 hours)');
  return value;
}
type BodyKind = 'createRoute' | 'updateRoute' | 'createTimetable' | 'updateTimetable' | 'generate' | 'reassign' | 'publish';
function validateBody(kind: BodyKind, input: Record<string, unknown>) {
  if (kind === 'createRoute' || kind === 'updateRoute') {
    const create = kind === 'createRoute';
    if (!keys(input,['lineId','name','serviceType','startsAt','endsAt','description','stops']) || !Object.keys(input).length) fail('Invalid route fields');
    if ((create || 'lineId' in input) && !uuid(input.lineId)) fail('Line ID must be a UUID');
    if ((create || 'name' in input) && !text(input.name)) fail('Route name is required');
    if ((create || 'serviceType' in input) && (typeof input.serviceType !== 'string' || !types.includes(input.serviceType))) fail('Invalid service type');
    for (const field of ['startsAt', 'endsAt']) {
      if (create || field in input) {
        const value = input[field];
        if (!clockTime(value)) fail(field + ' must be a local clock time (HH:mm or HH:mm:ss, 00–23 hours)');
        input[field] = normalizedClockTime(value);
      }
    }
    if ('startsAt' in input && 'endsAt' in input && input.startsAt === input.endsAt) fail('Service window start and end must differ');
    if ('description' in input && input.description !== null && (typeof input.description !== 'string' || input.description.includes('\0'))) fail('Description must be a string or null');
    return { ...input, ...('name' in input ? {name: String(input.name).trim()} : {}),
      ...(create || 'stops' in input ? {stops: routeStops(input.stops)} : {}) };
  }
  if (kind === 'createTimetable' || kind === 'updateTimetable') {
    const create = kind === 'createTimetable';
    const fields = ['routeVersionId','busId','driverId','weekdays','stopTimes',...(create ? ['routeId'] : [])];
    if (!keys(input,fields) || !Object.keys(input).length) fail('Invalid timetable fields');
    for (const key of ['busId','driverId',...(create ? ['routeId'] : [])]) {
      if ((create || key in input) && !uuid(input[key])) fail(key+' must be a UUID');
    }
    if ('routeVersionId' in input && !uuid(input.routeVersionId)) fail('Route version ID must be a UUID');
    if (create || 'weekdays' in input) {
      const days = input.weekdays;
      if (!Array.isArray(days) || !days.length || days.some(d => !Number.isInteger(d) || d<1 || d>7) || new Set(days).size !== days.length) fail('Select unique ISO weekdays (1–7)');
    }
    return { ...input, ...(create || 'stopTimes' in input ? {stopTimes: stopTimes(input.stopTimes)} : {}) };
  }
  if (kind === 'generate') {
    if (!keys(input,['startDate','endDate']) || !date(input.startDate) || !date(input.endDate)
      || input.endDate<input.startDate || Date.parse(input.endDate)-Date.parse(input.startDate)>365*86400000) fail('Select a valid date range of up to 366 days');
  } else if (kind === 'reassign') {
    if (!keys(input,['busId','driverId']) || !uuid(input.busId) || !uuid(input.driverId)) fail('Valid bus and driver IDs are required');
  } else if (!keys(input,['regularSeats']) || ('regularSeats' in input &&
      (typeof input.regularSeats !== 'number' || !Number.isInteger(input.regularSeats) || input.regularSeats<0 || input.regularSeats>2147483647))) {
    fail('Regular seats must be a nonnegative integer');
  }
  return input;
}
export function scheduleBody(kind: BodyKind): RequestHandler {
  return (req,res,next) => parseJson(req,res,(error?: {status?:number}) => {
    if (error) { res.status(error.status??400).json({error:'Invalid JSON request'}); return; }
    try {
      if (!object(req.body)) fail('Provide a JSON object');
      res.locals.scheduleBody = validateBody(kind, req.body);
      next();
    } catch (e) { res.status(400).json({error:(e as Error).message}); }
  });
}
export function scheduleId(name: string): RequestHandler {
  return (req,res,next) => {
    if (!uuid(req.params[name])) { res.status(400).json({error:name+' must be a UUID'}); return; }
    res.locals[name] = req.params[name]; next();
  };
}
export function scheduleQuery(departures = false): RequestHandler {
  return (req,res,next) => {
    const q=req.query;
    const base=parseCollectionQuery(departures ? {...q,status:'all'} : q);
    if (!base || ['companyId','lineId','routeId','timetableId'].some(k => q[k]!==undefined && !uuid(q[k]))
        || (q.serviceType!==undefined && (typeof q.serviceType!=='string'||!types.includes(q.serviceType)))) {
      res.status(400).json({error:'Invalid schedule filters'}); return;
    }
    if (departures) {
      if ((q.status!==undefined && (typeof q.status!=='string'||!statuses.includes(q.status))) ||
        (q.startDate!==undefined&&!date(q.startDate)) || (q.endDate!==undefined&&!date(q.endDate)) ||
        (typeof q.startDate==='string'&&typeof q.endDate==='string'&&q.startDate>q.endDate)) {
        res.status(400).json({error:'Invalid departure status or date range'}); return;
      }
      res.locals.scheduleQuery={...base,status:q.status??'all',companyId:q.companyId,routeId:q.routeId,
        timetableId:q.timetableId,startDate:q.startDate,endDate:q.endDate} as DepartureQuery;
    } else {
      res.locals.scheduleQuery={...base,companyId:q.companyId,lineId:q.lineId,serviceType:q.serviceType,routeId:q.routeId} as ScheduleQuery;
    }
    next();
  };
}
