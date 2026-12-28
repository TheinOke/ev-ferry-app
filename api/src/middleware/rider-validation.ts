import { json, type Request, type RequestHandler } from 'express';
import { parseCollectionQuery } from './collection-query.js';
import { uuidPattern } from '../utils/access-token.js';
import type { RiderDirectoryQuery } from '../models/rider.js';
export class RiderRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function requiredText(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000 || value.includes('\0')) throw new RiderRequestError(400, label + ' is required');
  return value.trim();
}
export function phone(value: unknown) {
  const number = requiredText(value, 'Phone number');
  if (!/^\+[1-9][0-9]{7,14}$/.test(number)) throw new RiderRequestError(400, 'Use an international E.164 phone number');
  return number;
}
export function id(value: unknown) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new RiderRequestError(400, 'Invalid identifier');
  return value.toLowerCase();
}
export function body(request: Request, keys: string[]) {
  if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)
      || Object.keys(request.body).some(key => !keys.includes(key))) throw new RiderRequestError(400, 'Invalid request body');
  return request.body as Record<string, unknown>;
}
export function expiry(value: unknown) {
  if (value === null) return null;
  if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)) || Date.parse(value) <= Date.now())
    throw new RiderRequestError(400, 'Provide a future expiry timestamp or null for indefinite');
  return value;
}
export function directoryQuery(request: Request): RiderDirectoryQuery {
  const parsed = parseCollectionQuery({ ...request.query, status: 'all' });
  const { bookingAccess, phoneVerified, registeredFrom, registeredTo } = request.query;
  function date(value: unknown) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
        || new Date(value).toISOString().slice(0,10)!==value || value.startsWith('0000')) throw new RiderRequestError(400,'Invalid registration date');
    return value;
  }
  const from = date(registeredFrom), to = date(registeredTo);
  if (!parsed || (bookingAccess !== undefined && (typeof bookingAccess !== 'string' || !['allowed','restricted','inactive'].includes(bookingAccess)))
      || (phoneVerified !== undefined && phoneVerified !== 'true' && phoneVerified !== 'false') || (from && to && from>to)) throw new RiderRequestError(400, 'Invalid directory filters');
  return { ...parsed, bookingAccess: bookingAccess as RiderDirectoryQuery['bookingAccess'],
    phoneVerified: phoneVerified === undefined ? undefined : phoneVerified === 'true', registeredFrom:from, registeredTo:to };
}

const parser = json({limit:'16kb'});
export const parseRiderJson: RequestHandler = (request,response,next) => parser(request,response,(error?:{status?:number})=>{
  if(error){response.status(error.status??400).json({error:'Invalid JSON request'});return;}
  next();
});

export function createRiderOtpThrottle(): RequestHandler {
  const attempts = new Map<string, { count: number; until: number }>();
  return (request, response, next) => {
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    const key = request.ip ?? 'unknown';
    const entry = attempts.get(key) ?? { count: 0, until: now + 60_000 };
    if (entry.count >= 30 || (!attempts.has(key) && attempts.size >= 10_000)) {
      response.status(429).json({ error: 'Too many verification requests. Try again later.' }); return;
    }
    entry.count++;
    attempts.set(key, entry);
    next();
  };
}
