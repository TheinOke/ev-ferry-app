import { json, type RequestHandler } from 'express';
import type { ListBusesQuery, UpdateBusRequest } from '../models/bus.js';
import { uuidPattern } from '../utils/access-token.js';
import { parseCollectionQuery } from './collection-query.js';

const parseJson = json({ limit: '16kb' });
const fields = ['fleetNumber', 'seatCapacity', 'registrationNumber', 'model', 'available'];

export const validateListBuses: RequestHandler = (request, response, next) => {
  const query = parseCollectionQuery(request.query);
  const { available } = request.query;
  if (!query || (available !== undefined && available !== 'true' && available !== 'false')) {
    response.status(400).json({ error: 'Invalid search, status, availability, page, or pageSize' });
    return;
  }
  const busQuery: ListBusesQuery = { ...query, available: available === undefined ? undefined : available === 'true' };
  response.locals.busQuery = busQuery;
  next();
};

export const validateBusId: RequestHandler = (request, response, next) => {
  const id = request.params.busId;
  if (typeof id !== 'string' || id.length !== 36 || !uuidPattern.test(id)) {
    response.status(400).json({ error: 'Bus ID must be a UUID' });
    return;
  }
  response.locals.busId = id;
  next();
};

export function validateBusBody(create: boolean): RequestHandler {
  return (request, response, next) => {
    parseJson(request, response, (error?: { status?: number }) => {
      if (error) {
        response.status(error.status ?? 400).json({ error: 'Invalid JSON request' });
        return;
      }
      const body: unknown = request.body;
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !fields.includes(key))) {
        response.status(400).json({ error: 'Provide fleet number, seat capacity, and optional registration number, model or availability' });
        return;
      }
      const input = body as Record<string, unknown>;
      const normalized: UpdateBusRequest = {};
      if (create || 'fleetNumber' in input) {
        if (typeof input.fleetNumber !== 'string' || !input.fleetNumber.trim() || input.fleetNumber.includes('\0')) {
          response.status(400).json({ error: 'Fleet number is required and must be a nonempty string' });
          return;
        }
        normalized.fleetNumber = input.fleetNumber.trim();
      }
      if (create || 'seatCapacity' in input) {
        const value = input.seatCapacity;
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
          response.status(400).json({ error: 'Seat capacity must be a positive integer' });
          return;
        }
        normalized.seatCapacity = value;
      }
      for (const field of ['registrationNumber', 'model'] as const) {
        if (!(field in input)) continue;
        const value = input[field];
        if (value !== null && (typeof value !== 'string' || value.includes('\0'))) {
          response.status(400).json({ error: `${field} must be a string or null` });
          return;
        }
        normalized[field] = value?.trim() || null;
      }
      if ('available' in input) {
        if (typeof input.available !== 'boolean') {
          response.status(400).json({ error: 'Availability must be true or false' });
          return;
        }
        normalized.available = input.available;
      }
      if (!Object.keys(normalized).length) {
        response.status(400).json({ error: 'Provide at least one field to update' });
        return;
      }
      response.locals.busBody = normalized;
      next();
    });
  };
}
