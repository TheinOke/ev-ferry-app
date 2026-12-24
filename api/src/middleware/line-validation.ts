import { json, type RequestHandler } from 'express';
import type { ListLinesQuery, UpdateLineRequest } from '../models/line.js';
import { uuidPattern } from '../utils/access-token.js';
import { parseCollectionQuery } from './collection-query.js';

const parseJson = json({ limit: '16kb' });

export const validateListLines: RequestHandler = (request, response, next) => {
  const query: ListLinesQuery | null = parseCollectionQuery(request.query);
  if (!query) {
    response.status(400).json({ error: 'Invalid search, status, page, or pageSize' });
    return;
  }
  response.locals.lineQuery = query;
  next();
};

export const validateLineId: RequestHandler = (request, response, next) => {
  const id = request.params.lineId;
  if (typeof id !== 'string' || id.length !== 36 || !uuidPattern.test(id)) {
    response.status(400).json({ error: 'Line ID must be a UUID' });
    return;
  }
  response.locals.lineId = id;
  next();
};

export function validateLineBody(create: boolean): RequestHandler {
  return (request, response, next) => {
    parseJson(request, response, (error?: { status?: number }) => {
      if (error) {
        response.status(error.status ?? 400).json({ error: 'Invalid JSON request' });
        return;
      }
      const body: unknown = request.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)
          || Object.keys(body).some(key => !['code', 'name', 'description'].includes(key))) {
        response.status(400).json({ error: 'Provide a JSON object with code, name, and optional description' });
        return;
      }
      const input = body as Record<string, unknown>;
      const normalized: UpdateLineRequest = {};
      for (const field of ['code', 'name'] as const) {
        const value = input[field];
        if (value === undefined && !create) continue;
        if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
          response.status(400).json({ error: `Line ${field} is required and must be a nonempty string` });
          return;
        }
        normalized[field] = value.trim();
      }
      if ('description' in input) {
        if (input.description !== null && (typeof input.description !== 'string' || input.description.includes('\0'))) {
          response.status(400).json({ error: 'Description must be a string or null' });
          return;
        }
        normalized.description = input.description?.trim() || null;
      }
      if (!Object.keys(normalized).length) {
        response.status(400).json({ error: 'Provide at least one field to update' });
        return;
      }
      response.locals.lineBody = normalized;
      next();
    });
  };
}
