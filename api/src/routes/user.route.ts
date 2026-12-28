import { Router } from 'express';
import type { Pool } from 'pg';
import { createUserController } from '../controllers/user.controller.js';
import { authenticateAccess, requireRole, verifyBearerToken } from '../middleware/access.js';
import { validateUserBody, validateUserId, validateUserQuery } from '../middleware/user-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createUserRepository } from '../repositories/user.repository.js';
import { createUserService } from '../services/user.service.js';
import { createAccessTokens } from '../utils/access-token.js';

export function createUserRouter(database:Pool,secret:Buffer):Router {
  const router=Router(), users=Router(), roles=Router();
  const auth=createAuthRepository(database);
  const controller=createUserController(createUserService(createUserRepository(database)));
  const protect=[verifyBearerToken(createAccessTokens(secret).verify),authenticateAccess(auth.getAccess,auth.isRevoked),requireRole('root_admin')];
  users.use(...protect);
  roles.use(...protect);
  roles.get('/',controller.roles);
  users.get('/',validateUserQuery,controller.list);
  users.get('/:userId',validateUserId,controller.get);
  users.post('/',validateUserBody('create'),controller.create);
  users.patch('/:userId',validateUserId,validateUserBody('profile'),controller.update);
  users.patch('/:userId/phone',validateUserId,validateUserBody('phone'),controller.changePhone);
  users.put('/:userId/access',validateUserId,validateUserBody('access'),controller.updateAccess);
  users.patch('/:userId/status',validateUserId,validateUserBody('status'),controller.updateStatus);
  users.post('/:userId/revoke-sessions',validateUserId,controller.revokeSessions);
  router.use('/users',users);
  router.use('/roles',roles);
  return router;
}
