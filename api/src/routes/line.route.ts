import { Router } from 'express';
import type { Pool } from 'pg';
import { createLineController } from '../controllers/line.controller.js';
import { authenticateAccess, requireRole, verifyBearerToken } from '../middleware/access.js';
import { validateLineBody, validateLineId, validateListLines } from '../middleware/line-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createLineRepository } from '../repositories/line.repository.js';
import { createLineService } from '../services/line.service.js';
import { createAccessTokens } from '../utils/access-token.js';

export function createLineRouter(database: Pool, secret: Buffer): Router {
  const router = Router();
  const auth = createAuthRepository(database);
  const controller = createLineController(createLineService(createLineRepository(database)));
  router.use(verifyBearerToken(createAccessTokens(secret).verify), authenticateAccess(auth.getAccess, auth.isRevoked),
    requireRole('root_admin', 'dispatcher'));
  router.get('/', validateListLines, controller.list);
  router.get('/:lineId', validateLineId, controller.get);
  router.post('/', validateLineBody(true), controller.create);
  router.patch('/:lineId', validateLineId, validateLineBody(false), controller.update);
  router.delete('/:lineId', validateLineId, controller.retire);
  return router;
}
