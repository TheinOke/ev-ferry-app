import type { RequestHandler, Response } from 'express';
import { DriverError, type createDriverService } from '../services/driver.service.js';

function respondToError(response: Response, error: unknown) {
  if (error instanceof DriverError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  const dbError = error as { code?: string; constraint?: string; message?: string } | undefined;
  if (dbError?.code === '23505' && dbError.constraint === 'accounts_live_phone') {
    response.status(409).json({ error: 'An account with this phone number already exists' });
  } else if (dbError?.code === '23514' && dbError.constraint === 'driver_account_inactive') {
    response.status(409).json({ error: 'Reactivate the driver account before making it available' });
  } else if (dbError?.code === '23514' && dbError.constraint === 'driver_running_departure') {
    response.status(409).json({ error: 'Replace the driver on running departures before making this change' });
  } else if ((dbError?.code === '23514' && dbError.constraint === 'driver_has_active_assignments')
      || (dbError?.code === 'P0001' && dbError.message === 'Reassign active departures before retiring this resource')) {
    response.status(409).json({ error: 'Reassign active departures and weekly timetables before retiring this driver' });
  } else if (dbError?.code === '42501') {
    response.status(403).json({ error: 'Driver management action is forbidden' });
  } else {
    response.status(503).json({ error: 'Driver management is temporarily unavailable' });
  }
}

export function createDriverController(service: ReturnType<typeof createDriverService>) {
  const list: RequestHandler = async (_request, response) => {
    try { response.json(await service.list(response.locals.accountAccess.sub, response.locals.driverQuery)); }
    catch (error) { respondToError(response, error); }
  };
  const get: RequestHandler = async (_request, response) => {
    try { response.json(await service.get(response.locals.accountAccess.sub, response.locals.driverId)); }
    catch (error) { respondToError(response, error); }
  };
  const create: RequestHandler = async (_request, response) => {
    try {
      const driver = await service.create(response.locals.accountAccess.sub, response.locals.driverBody);
      response.location('/drivers/' + driver.id).status(201).json(driver);
    } catch (error) { respondToError(response, error); }
  };
  const update: RequestHandler = async (_request, response) => {
    try { response.json(await service.update(response.locals.accountAccess.sub, response.locals.driverId, response.locals.driverBody)); }
    catch (error) { respondToError(response, error); }
  };
  const changePhone: RequestHandler = async (_request, response) => {
    try { response.json(await service.changePhone(response.locals.accountAccess.sub, response.locals.driverId, response.locals.driverPhone)); }
    catch (error) { respondToError(response, error); }
  };
  const retire: RequestHandler = async (_request, response) => {
    try {
      await service.retire(response.locals.accountAccess.sub, response.locals.driverId);
      response.status(204).end();
    } catch (error) { respondToError(response, error); }
  };
  return { list, get, create, update, changePhone, retire };
}
