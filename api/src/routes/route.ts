import { Router } from 'express';
import type { Pool } from 'pg';
import { createAuthRouter } from './auth.route.js';
import { createAuditRouter } from './audit.route.js';
import { createBusRouter } from './bus.route.js';
import { createCompanyRouter } from './company.route.js';
import { createCompanyRosterRouter } from './company-roster.route.js';
import { createFerryAssignmentRouter } from './ferry-assignment.route.js';
import { createDriverRouter } from './driver.route.js';
import { createDocumentationRouter } from './documentation.route.js';
import { createHealthRouter } from './health.route.js';
import { createLineRouter } from './line.route.js';
import { createScheduleRouter } from './schedule.route.js';
import { createStopRouter } from './stop.route.js';
import { createUserRouter } from './user.route.js';
import { createRiderRouter } from './rider.route.js';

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
    const key = Buffer.from(secret, 'hex');
    router.use('/auth', createAuthRouter(database, key));
    router.use('/audit-logs', createAuditRouter(database, key));
    router.use('/lines', createLineRouter(database, key));
    router.use('/stops', createStopRouter(database, key));
    router.use('/buses', createBusRouter(database, key));
    router.use(createCompanyRosterRouter(database,key));
    router.use(createFerryAssignmentRouter(database,key));
    router.use('/companies', createCompanyRouter(database, key));
    router.use('/drivers', createDriverRouter(database, key));
    router.use(createScheduleRouter(database, key));
    router.use(createUserRouter(database, key));
    router.use(createRiderRouter(database, key));
  }
  return router;
}
