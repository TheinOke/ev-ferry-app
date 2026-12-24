import { json, type RequestHandler } from 'express';
import type { ListStopsQuery, UpdateStopRequest } from '../models/stop.js';
import { uuidPattern } from '../utils/access-token.js';
import { parseCollectionQuery } from './collection-query.js';

const parseJson = json({ limit: '16kb' });
const fields = ['name', 'latitude', 'longitude', 'address', 'landmark'];

export const validateListStops: RequestHandler = (request, response, next) => {
  const query: ListStopsQuery | null = parseCollectionQuery(request.query);
  if (!query) {
    response.status(400).json({ error: 'Invalid search, status, page, or pageSize' });
    return;
  }
  response.locals.stopQuery = query;
  next();
};

export const validateStopId: RequestHandler = (request, response, next) => {
  const id = request.params.stopId;
  if (typeof id !== 'string' || id.length !== 36 || !uuidPattern.test(id)) {
    response.status(400).json({ error: 'Stop ID must be a UUID' });
    return;
  }
  response.locals.stopId = id;
  next();
};

export function validateStopBody(create: boolean): RequestHandler {
  return (request, response, next) => {
    parseJson(request, response, (error?: { status?: number }) => {
      if (error) {
        response.status(error.status ?? 400).json({ error: 'Invalid JSON request' });
        return;
      }
      const body: unknown = request.body;
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !fields.includes(key))) {
        response.status(400).json({ error: 'Provide stop name, latitude, longitude, and optional address or landmark' });
        return;
      }
      const input = body as Record<string, unknown>;
      const normalized: UpdateStopRequest = {};
      if (create || 'name' in input) {
        if (typeof input.name !== 'string' || !input.name.trim() || input.name.includes('\0')) {
          response.status(400).json({ error: 'Stop name is required and must be a nonempty string' });
          return;
        }
        normalized.name = input.name.trim();
      }
      for (const [field, limit] of [['latitude', 90], ['longitude', 180]] as const) {
        if (!create && !(field in input)) continue;
        const value = input[field];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < -limit || value > limit) {
          response.status(400).json({ error: `Stop ${field} must be a number between ${-limit} and ${limit}` });
          return;
        }
        normalized[field] = value;
      }
      for (const field of ['address', 'landmark'] as const) {
        if (!(field in input)) continue;
        const value = input[field];
        if (value !== null && (typeof value !== 'string' || value.includes('\0'))) {
          response.status(400).json({ error: `Stop ${field} must be a string or null` });
          return;
        }
        normalized[field] = value?.trim() || null;
      }
      if (!Object.keys(normalized).length) {
        response.status(400).json({ error: 'Provide at least one field to update' });
        return;
      }
      response.locals.stopBody = normalized;
      next();
    });
  };
}
