import { Router } from 'express';
import type { Pool } from 'pg';
import { createBusController } from '../controllers/bus.controller.js';
import { authenticateAccess, requireRole, verifyBearerToken } from '../middleware/access.js';
import { validateListBuses, validateBusBody, validateBusId } from '../middleware/bus-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createBusRepository } from '../repositories/bus.repository.js';
import { createBusService } from '../services/bus.service.js';
import { createAccessTokens } from '../utils/access-token.js';

export function createBusRouter(database: Pool, secret: Buffer): Router {
  const router = Router();
  const auth = createAuthRepository(database);
  const controller = createBusController(createBusService(createBusRepository(database)));
  router.use(verifyBearerToken(createAccessTokens(secret).verify), authenticateAccess(auth.getAccess, auth.isRevoked),
    requireRole('root_admin', 'dispatcher'));
  router.get('/', validateListBuses, controller.list);
  router.get('/:busId', validateBusId, controller.get);
  router.post('/', validateBusBody(true), controller.create);
  router.patch('/:busId', validateBusId, validateBusBody(false), controller.update);
  router.delete('/:busId', validateBusId, controller.retire);
  return router;
}
