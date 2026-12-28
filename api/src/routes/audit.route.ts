import { Router } from 'express';
import type { Pool } from 'pg';
import { createAuditController } from '../controllers/audit.controller.js';
import { authenticateAccess, requireRole, verifyBearerToken } from '../middleware/access.js';
import { validateAuditId, validateAuditQuery } from '../middleware/audit-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createAuditRepository } from '../repositories/audit.repository.js';
import { createAuditService } from '../services/audit.service.js';
import { createAccessTokens } from '../utils/access-token.js';
export function createAuditRouter(database:Pool,secret:Buffer):Router {
  const router=Router();
  const auth=createAuthRepository(database);
  const controller=createAuditController(createAuditService(createAuditRepository(database)));
  router.use(verifyBearerToken(createAccessTokens(secret).verify),authenticateAccess(auth.getAccess,auth.isRevoked),requireRole('root_admin'));
  router.get('/',validateAuditQuery,controller.list);
  router.get('/resources',controller.resources);
  router.get('/:auditId',validateAuditId,controller.get);
  return router;
}
