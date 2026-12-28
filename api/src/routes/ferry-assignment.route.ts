import {Router} from 'express';
import type {Pool} from 'pg';
import {createFerryAssignmentController} from '../controllers/ferry-assignment.controller.js';
import {authenticateAccess,requireCompanyAccess,requireRole,verifyBearerToken} from '../middleware/access.js';
import {parseRiderJson} from '../middleware/rider-validation.js';
import {createAuthRepository} from '../repositories/auth.repository.js';
import {createFerryAssignmentRepository} from '../repositories/ferry-assignment.repository.js';
import {createFerryAssignmentService} from '../services/ferry-assignment.service.js';
import {createAccessTokens} from '../utils/access-token.js';

export function createFerryAssignmentRouter(pool:Pool,secret:Buffer){
  const router=Router(), scoped=Router({mergeParams:true});
  const auth=createAuthRepository(pool);
  const verify=verifyBearerToken(createAccessTokens(secret).verify),authenticate=authenticateAccess(auth.getAccess,auth.isRevoked);
  const controller=createFerryAssignmentController(createFerryAssignmentService(createFerryAssignmentRepository(pool)));
  scoped.use(verify,authenticate,requireRole('root_admin','company_hr'),requireCompanyAccess(),parseRiderJson);
  scoped.get('/',controller.list);
  scoped.post('/',controller.create);
  scoped.get('/options',controller.options);
  scoped.get('/compatible-departures',controller.departures);
  scoped.get('/members/:membershipId',controller.member);
  scoped.get('/:assignmentId',controller.detail);
  scoped.get('/:assignmentId/history',controller.history);
  scoped.get('/:assignmentId/change-preview',controller.preview);
  scoped.post('/:assignmentId/replace',controller.replace);
  scoped.post('/:assignmentId/end',controller.end);
  scoped.post('/:assignmentId/cancel',controller.cancel);
  router.use('/companies/:companyId/assignments',scoped);
  router.get('/rider/ferry-assignments',verify,authenticate,requireRole('rider'),controller.own);
  return router;
}
