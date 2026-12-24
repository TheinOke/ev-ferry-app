import { Router } from 'express';
import type { Pool } from 'pg';
import { createHealthController } from '../controllers/health.controller.js';
import { createHealthRepository } from '../repositories/health.repository.js';
import { createHealthService } from '../services/health.service.js';

export function createHealthRouter(database: Pool): Router {
  const router = Router();
  const checkDatabaseConnection = createHealthRepository(database);
  const isDatabaseAvailable = createHealthService(checkDatabaseConnection);

  router.get('/health', createHealthController(isDatabaseAvailable));
  return router;
}
