import { Router } from 'express';
import type { Pool } from 'pg';
import { createAuthRouter } from './auth.route.js';
import { createDocumentationRouter } from './documentation.route.js';
import { createHealthRouter } from './health.route.js';

export function createRouter(database: Pool): Router {
  const router = Router();
  router.use(createHealthRouter(database));
  router.use(createDocumentationRouter());
  if (process.env.ENABLE_SIGN_IN_PREVIEW === 'true'
      && (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test')) {
    const secret = process.env.SIGN_IN_PREVIEW_SECRET;
    if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) {
      throw new Error('SIGN_IN_PREVIEW_SECRET must contain 64 hexadecimal characters');
    }
    router.use('/auth', createAuthRouter(database, Buffer.from(secret, 'hex')));
  }
  return router;
}
