import type { RequestHandler, Response } from 'express';
import { LineError, type createLineService } from '../services/line.service.js';

function respondToError(response: Response, error: unknown) {
  if (error instanceof LineError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  const dbError = error as { code?: string; constraint?: string } | undefined;
  if (dbError?.code === '23505' && dbError.constraint === 'lines_active_code') {
    response.status(409).json({ error: 'An active line with this code already exists' });
  } else if (dbError?.code === '23514' && dbError.constraint === 'line_has_active_routes') {
    response.status(409).json({ error: 'Retire the active routes before retiring this line' });
  } else if (dbError?.code === '42501') {
    response.status(403).json({ error: 'Line management is forbidden' });
  } else {
    response.status(503).json({ error: 'Line management is temporarily unavailable' });
  }
}

export function createLineController(service: ReturnType<typeof createLineService>) {
  const list: RequestHandler = async (_request, response) => {
    try {
      response.json(await service.list(response.locals.accountAccess.sub, response.locals.lineQuery));
    } catch (error) { respondToError(response, error); }
  };
  const get: RequestHandler = async (_request, response) => {
    try {
      response.json(await service.get(response.locals.accountAccess.sub, response.locals.lineId));
    } catch (error) { respondToError(response, error); }
  };
  const create: RequestHandler = async (_request, response) => {
    try {
      const line = await service.create(response.locals.accountAccess.sub, response.locals.lineBody);
      response.location(`/lines/${line.id}`).status(201).json(line);
    } catch (error) { respondToError(response, error); }
  };
  const update: RequestHandler = async (_request, response) => {
    try {
      response.json(await service.update(response.locals.accountAccess.sub, response.locals.lineId, response.locals.lineBody));
    } catch (error) { respondToError(response, error); }
  };
  const retire: RequestHandler = async (_request, response) => {
    try {
      await service.retire(response.locals.accountAccess.sub, response.locals.lineId);
      response.status(204).end();
    } catch (error) { respondToError(response, error); }
  };
  return { list, get, create, update, retire };
}
