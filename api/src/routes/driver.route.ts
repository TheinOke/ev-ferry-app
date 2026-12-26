import { Router } from 'express';
import type { Pool } from 'pg';
import { createDriverController } from '../controllers/driver.controller.js';
import { authenticateAccess, requireRole, verifyBearerToken } from '../middleware/access.js';
import { validateListDrivers, validateDriverBody, validateDriverId, validateDriverPhone } from '../middleware/driver-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createDriverRepository } from '../repositories/driver.repository.js';
import { createDriverService } from '../services/driver.service.js';
import { createAccessTokens } from '../utils/access-token.js';

export function createDriverRouter(database: Pool, secret: Buffer): Router {
  const router = Router();
  const auth = createAuthRepository(database);
  const controller = createDriverController(createDriverService(createDriverRepository(database)));
  router.use(verifyBearerToken(createAccessTokens(secret).verify), authenticateAccess(auth.getAccess, auth.isRevoked),
    requireRole('root_admin', 'dispatcher'));
  router.get('/', validateListDrivers, controller.list);
  router.get('/:driverId', validateDriverId, controller.get);
  router.post('/', validateDriverBody(true), controller.create);
  router.patch('/:driverId', validateDriverId, validateDriverBody(false), controller.update);
  router.patch('/:driverId/phone', validateDriverId, validateDriverPhone, controller.changePhone);
  router.delete('/:driverId', validateDriverId, controller.retire);
  return router;
}
