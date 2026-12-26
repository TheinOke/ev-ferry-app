import type { RequestHandler, Response } from 'express';
import { BusError, type createBusService } from '../services/bus.service.js';

function respondToError(response: Response, error: unknown) {
  if (error instanceof BusError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  const dbError = error as { code?: string; constraint?: string; message?: string } | undefined;
  if (dbError?.code === '23505' && dbError.constraint === 'buses_fleet_number_key') {
    response.status(409).json({ error: 'A bus with this fleet number already exists' });
  } else if (dbError?.code === '23514' && dbError.constraint === 'bus_capacity_locked') {
    response.status(409).json({ error: 'Reassign active departures before changing this bus capacity' });
  } else if ((dbError?.code === '23514' && dbError.constraint === 'bus_has_active_assignments')
      || (dbError?.code === 'P0001' && dbError.message === 'Reassign active departures before retiring this resource')) {
    response.status(409).json({ error: 'Reassign active departures and weekly timetables before retiring this bus' });
  } else if (dbError?.code === '42501') {
    response.status(403).json({ error: 'Bus management is forbidden' });
  } else {
    response.status(503).json({ error: 'Bus management is temporarily unavailable' });
  }
}

export function createBusController(service: ReturnType<typeof createBusService>) {
  const list: RequestHandler = async (_request, response) => {
    try { response.json(await service.list(response.locals.accountAccess.sub, response.locals.busQuery)); }
    catch (error) { respondToError(response, error); }
  };
  const get: RequestHandler = async (_request, response) => {
    try { response.json(await service.get(response.locals.accountAccess.sub, response.locals.busId)); }
    catch (error) { respondToError(response, error); }
  };
  const create: RequestHandler = async (_request, response) => {
    try {
      const bus = await service.create(response.locals.accountAccess.sub, response.locals.busBody);
      response.location(`/buses/${bus.id}`).status(201).json(bus);
    } catch (error) { respondToError(response, error); }
  };
  const update: RequestHandler = async (_request, response) => {
    try { response.json(await service.update(response.locals.accountAccess.sub, response.locals.busId, response.locals.busBody)); }
    catch (error) { respondToError(response, error); }
  };
  const retire: RequestHandler = async (_request, response) => {
    try {
      await service.retire(response.locals.accountAccess.sub, response.locals.busId);
      response.status(204).end();
    } catch (error) { respondToError(response, error); }
  };
  return { list, get, create, update, retire };
}
