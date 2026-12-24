import type { RequestHandler, Response } from 'express';
import { StopError, type createStopService } from '../services/stop.service.js';

function respondToError(response: Response, error: unknown) {
  if (error instanceof StopError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  const dbError = error as { code?: string; constraint?: string } | undefined;
  if (dbError?.code === '23514' && dbError.constraint === 'stop_location_locked') {
    response.status(409).json({ error: 'This stop location is protected; create a new stop to relocate it' });
  } else if (dbError?.code === '23514' && dbError.constraint === 'stop_has_active_references') {
    response.status(409).json({ error: 'Resolve active routes, rider assignments, and departures before retiring this stop' });
  } else if (dbError?.code === '42501') {
    response.status(403).json({ error: 'Stop management is forbidden' });
  } else {
    response.status(503).json({ error: 'Stop management is temporarily unavailable' });
  }
}

export function createStopController(service: ReturnType<typeof createStopService>) {
  const list: RequestHandler = async (_request, response) => {
    try { response.json(await service.list(response.locals.accountAccess.sub, response.locals.stopQuery)); }
    catch (error) { respondToError(response, error); }
  };
  const get: RequestHandler = async (_request, response) => {
    try { response.json(await service.get(response.locals.accountAccess.sub, response.locals.stopId)); }
    catch (error) { respondToError(response, error); }
  };
  const create: RequestHandler = async (_request, response) => {
    try {
      const stop = await service.create(response.locals.accountAccess.sub, response.locals.stopBody);
      response.location(`/stops/${stop.id}`).status(201).json(stop);
    } catch (error) { respondToError(response, error); }
  };
  const update: RequestHandler = async (_request, response) => {
    try { response.json(await service.update(response.locals.accountAccess.sub, response.locals.stopId, response.locals.stopBody)); }
    catch (error) { respondToError(response, error); }
  };
  const retire: RequestHandler = async (_request, response) => {
    try {
      await service.retire(response.locals.accountAccess.sub, response.locals.stopId);
      response.status(204).end();
    } catch (error) { respondToError(response, error); }
  };
  return { list, get, create, update, retire };
}
