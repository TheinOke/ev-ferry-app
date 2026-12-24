import { Router } from 'express';
import type { Pool } from 'pg';
import { createAuthController } from '../controllers/auth.controller.js';
import { validateSignInOtp, validateSignInPhone } from '../middleware/sign-in-phone.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createAuthService } from '../services/auth.service.js';

export function createAuthRouter(database: Pool, secret: Buffer): Router {
  const router = Router();
  const controller = createAuthController(createAuthService(createAuthRepository(database), secret));

  router.post('/sign-in', validateSignInPhone, controller.signIn);
  router.post('/verify-otp', validateSignInPhone, validateSignInOtp, controller.verifyOtp);
  return router;
}
