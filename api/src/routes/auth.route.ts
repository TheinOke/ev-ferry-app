import { Router } from 'express';
import type { Pool } from 'pg';
import { createAuthController } from '../controllers/auth.controller.js';
import { authenticateAccess, requireCompanyAccess, requireRole } from '../middleware/access.js';
import { validateSignInOtp, validateSignInPhone } from '../middleware/sign-in-phone.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createAuthService } from '../services/auth.service.js';
import { createAccessTokens } from '../utils/access-token.js';

export function createAuthRouter(database: Pool, secret: Buffer): Router {
  const router = Router();
  const repository = createAuthRepository(database);
  const tokens = createAccessTokens(secret);
  const controller = createAuthController(createAuthService(repository, secret, tokens));
  const authenticate = authenticateAccess(tokens.verify, repository.getAccess);

  router.post('/sign-in', validateSignInPhone, controller.signIn);
  router.post('/verify-otp', validateSignInPhone, validateSignInOtp, controller.verifyOtp);
  router.get('/me', authenticate, (_request, response) => {
    response.json(response.locals.accountAccess);
  });
  router.get('/dispatch-access', authenticate, requireRole('root_admin', 'dispatcher'), (_request, response) => {
    response.json({ allowed: true });
  });
  router.get('/companies', authenticate, requireRole('root_admin', 'company_hr'), async (_request, response) => {
    try {
      response.json({ companies: await repository.listCompanies(response.locals.accountAccess) });
    } catch {
      response.status(503).json({ error: 'The company list is temporarily unavailable' });
    }
  });
  router.get('/companies/:companyId/access', authenticate, requireRole('root_admin', 'company_hr'),
    requireCompanyAccess(), (request, response) => {
      response.json({ allowed: true, companyId: request.params.companyId.toLowerCase() });
    });
  return router;
}
