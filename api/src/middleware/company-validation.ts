import { json, type RequestHandler } from 'express';
import type { UpdateCompanyRequest } from '../models/company.js';
import { parseCollectionQuery } from './collection-query.js';
import { uuidPattern } from '../utils/access-token.js';

const parseJson = json({ limit: '16kb' });
export const validateCompanyQuery: RequestHandler = (request, response, next) => {
  const query = parseCollectionQuery(request.query);
  if (!query) { response.status(400).json({ error: 'Invalid search, status, page, or pageSize' }); return; }
  response.locals.companyQuery = query;
  next();
};
export const validateCompanyId: RequestHandler = (request, response, next) => {
  const id = request.params.companyId;
  if (typeof id !== 'string' || id.length !== 36 || !uuidPattern.test(id)) {
    response.status(400).json({ error: 'Company ID must be a UUID' }); return;
  }
  response.locals.companyId = id;
  next();
};
export function validateCompanyBody(create: boolean): RequestHandler {
  return (request, response, next) => parseJson(request, response, (error?: { status?: number }) => {
    if (error) { response.status(error.status ?? 400).json({ error: 'Invalid JSON request' }); return; }
    const input: unknown = request.body;
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(key => !['code', 'name'].includes(key))) {
      response.status(400).json({ error: 'Provide a JSON object with code and name' }); return;
    }
    const body = input as Record<string, unknown>;
    const normalized: UpdateCompanyRequest = {};
    for (const key of ['code', 'name'] as const) {
      const value = body[key];
      if (value === undefined && !create) continue;
      if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
        response.status(400).json({ error: `Company ${key} is required and must be a nonempty string` }); return;
      }
      normalized[key] = value.trim();
    }
    if (!Object.keys(normalized).length) { response.status(400).json({ error: 'Provide at least one field to update' }); return; }
    response.locals.companyBody = normalized;
    next();
  });
}
