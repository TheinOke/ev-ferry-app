import { json, type RequestHandler } from 'express';
import type { CreateDriverRequest, UpdateDriverRequest } from '../models/driver.js';
import { uuidPattern } from '../utils/access-token.js';
import { parseCollectionQuery } from './collection-query.js';

const parseJson = json({ limit: '16kb' });
const phonePattern = /^\+[1-9][0-9]{7,14}$/;
const editFields = ['fullName', 'licenseNumber', 'available'];

function normalizePhone(value: unknown): string | null {
  const phone = typeof value === 'string' ? value.trim() : '';
  return phonePattern.test(phone) ? phone : null;
}

export const validateListDrivers: RequestHandler = (request, response, next) => {
  const query = parseCollectionQuery(request.query);
  const { available } = request.query;
  if (!query || (available !== undefined && available !== 'true' && available !== 'false')) {
    response.status(400).json({ error: 'Invalid search, status, availability, page, or pageSize' });
    return;
  }
  response.locals.driverQuery = { ...query, available: available === undefined ? undefined : available === 'true' };
  next();
};

export const validateDriverId: RequestHandler = (request, response, next) => {
  const id = request.params.driverId;
  if (typeof id !== 'string' || id.length !== 36 || !uuidPattern.test(id)) {
    response.status(400).json({ error: 'Driver ID must be a UUID' });
    return;
  }
  response.locals.driverId = id;
  next();
};

export function validateDriverBody(create: boolean): RequestHandler {
  return (request, response, next) => {
    parseJson(request, response, (error?: { status?: number }) => {
      if (error) { response.status(error.status ?? 400).json({ error: 'Invalid JSON request' }); return; }
      const fields = create ? [...editFields, 'phone'] : editFields;
      const body: unknown = request.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)
          || Object.keys(body).some(key => !fields.includes(key))) {
        response.status(400).json({ error: 'Invalid driver fields; use the dedicated endpoint to change phone number' });
        return;
      }
      const input = body as Record<string, unknown>;
      const normalized: UpdateDriverRequest = {};
      if (create || 'fullName' in input) {
        if (typeof input.fullName !== 'string' || !input.fullName.trim() || input.fullName.includes('\0')) {
          response.status(400).json({ error: 'Full name is required and must be a nonempty string' }); return;
        }
        normalized.fullName = input.fullName.trim();
      }
      if ('licenseNumber' in input) {
        const value = input.licenseNumber;
        if (value !== null && (typeof value !== 'string' || value.includes('\0'))) {
          response.status(400).json({ error: 'Licence number must be a string or null' }); return;
        }
        normalized.licenseNumber = value?.trim() || null;
      }
      if ('available' in input) {
        if (typeof input.available !== 'boolean') {
          response.status(400).json({ error: 'Availability must be true or false' }); return;
        }
        normalized.available = input.available;
      }
      if (create) {
        const phone = normalizePhone(input.phone);
        if (!phone) { response.status(400).json({ error: 'Provide a phone number in international E.164 format' }); return; }
        const data: CreateDriverRequest = { ...normalized, fullName: normalized.fullName!, phone };
        response.locals.driverBody = data;
      } else {
        if (!Object.keys(normalized).length) {
          response.status(400).json({ error: 'Provide at least one field to update' }); return;
        }
        response.locals.driverBody = normalized;
      }
      next();
    });
  };
}

export const validateDriverPhone: RequestHandler = (request, response, next) => {
  parseJson(request, response, (error?: { status?: number }) => {
    if (error) { response.status(error.status ?? 400).json({ error: 'Invalid JSON request' }); return; }
    const body: unknown = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'phone')) {
      response.status(400).json({ error: 'Provide only the new phone number' }); return;
    }
    const phone = normalizePhone((body as Record<string, unknown>).phone);
    if (!phone) { response.status(400).json({ error: 'Provide a phone number in international E.164 format' }); return; }
    response.locals.driverPhone = phone;
    next();
  });
};
