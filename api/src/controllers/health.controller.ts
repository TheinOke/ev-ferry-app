import type { RequestHandler } from 'express';

export function createHealthController(isDatabaseAvailable: () => Promise<boolean>): RequestHandler {
  return async (_request, response) => {
    if (await isDatabaseAvailable()) {
      response.json({ status: 'ok', database: 'connected' });
      return;
    }

    response.status(503).json({ status: 'unavailable', database: 'disconnected' });
  };
}
