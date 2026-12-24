import { Router } from 'express';
import type { Pool } from 'pg';
import { createHealthRouter } from './health.route.js';

export function createRouter(database: Pool): Router {
  const router = Router();
  router.use(createHealthRouter(database));
  return router;
}
