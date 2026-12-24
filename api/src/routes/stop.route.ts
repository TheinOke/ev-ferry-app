import { Router } from 'express';
import type { Pool } from 'pg';
import { createStopController } from '../controllers/stop.controller.js';
import { authenticateAccess, requireRole, verifyBearerToken } from '../middleware/access.js';
import { validateListStops, validateStopBody, validateStopId } from '../middleware/stop-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createStopRepository } from '../repositories/stop.repository.js';
import { createStopService } from '../services/stop.service.js';
import { createAccessTokens } from '../utils/access-token.js';

export function createStopRouter(database: Pool, secret: Buffer): Router {
  const router = Router();
  const auth = createAuthRepository(database);
  const controller = createStopController(createStopService(createStopRepository(database)));
  router.use(verifyBearerToken(createAccessTokens(secret).verify), authenticateAccess(auth.getAccess, auth.isRevoked),
    requireRole('root_admin', 'dispatcher'));
  router.get('/', validateListStops, controller.list);
  router.get('/:stopId', validateStopId, controller.get);
  router.post('/', validateStopBody(true), controller.create);
  router.patch('/:stopId', validateStopId, validateStopBody(false), controller.update);
  router.delete('/:stopId', validateStopId, controller.retire);
  return router;
}
