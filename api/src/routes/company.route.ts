import { Router } from 'express';
import type { Pool } from 'pg';
import { createCompanyController } from '../controllers/company.controller.js';
import { authenticateAccess, requireRole, verifyBearerToken } from '../middleware/access.js';
import { validateCompanyBody, validateCompanyId, validateCompanyQuery } from '../middleware/company-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createCompanyRepository } from '../repositories/company.repository.js';
import { createCompanyService } from '../services/company.service.js';
import { createAccessTokens } from '../utils/access-token.js';

export function createCompanyRouter(database: Pool, secret: Buffer): Router {
  const router=Router();
  const auth=createAuthRepository(database);
  const controller=createCompanyController(createCompanyService(createCompanyRepository(database)));
  router.use(verifyBearerToken(createAccessTokens(secret).verify),authenticateAccess(auth.getAccess,auth.isRevoked),requireRole('root_admin'));
  router.get('/',validateCompanyQuery,controller.list);
  router.get('/:companyId',validateCompanyId,controller.get);
  router.post('/',validateCompanyBody(true),controller.create);
  router.patch('/:companyId',validateCompanyId,validateCompanyBody(false),controller.update);
  router.delete('/:companyId',validateCompanyId,controller.retire);
  return router;
}
