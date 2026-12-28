import { json,Router } from 'express';
import type { Pool } from 'pg';
import { createCompanyRosterController } from '../controllers/company-roster.controller.js';
import { authenticateAccess,requireCompanyAccess,requireRole,verifyBearerToken } from '../middleware/access.js';
import { parseRiderJson } from '../middleware/rider-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import { createCompanyRosterRepository } from '../repositories/company-roster.repository.js';
import { createRiderRepository } from '../repositories/rider.repository.js';
import { createCompanyRosterService } from '../services/company-roster.service.js';
import { createRiderService } from '../services/rider.service.js';
import { createAccessTokens } from '../utils/access-token.js';

export function createCompanyRosterRouter(pool:Pool,secret:Buffer) {
  const router=Router(), roster=Router({mergeParams:true});
  const auth=createAuthRepository(pool);
  const verify=verifyBearerToken(createAccessTokens(secret).verify), authenticate=authenticateAccess(auth.getAccess,auth.isRevoked);
  const controller=createCompanyRosterController(createCompanyRosterService(createCompanyRosterRepository(pool),createRiderService(createRiderRepository(pool),secret)));
  roster.use(verify,authenticate,requireRole('root_admin','company_hr'),requireCompanyAccess());
  const batchParser=json({limit:'512kb'});
  roster.post('/batch',(req,res,next)=>batchParser(req,res,(error?:{status?:number})=>{
    if(error){res.status(error.status??400).json({error:'Invalid or oversized batch request'});return;}
    next();
  }),controller.batch);
  roster.use(parseRiderJson);
  roster.get('/',controller.list);
  roster.post('/',controller.create);
  roster.get('/identity-challenges/:challengeId',controller.challenge);
  roster.post('/identity-challenges/:challengeId/resend',controller.resend);
  roster.get('/:membershipId',controller.get);
  roster.patch('/:membershipId',controller.edit);
  roster.patch('/:membershipId/pending-phone',controller.correctPhone);
  roster.post('/:membershipId/phone-change',controller.phoneChange);
  roster.get('/:membershipId/history',controller.history);
  roster.get('/:membershipId/end-preview',controller.endPreview);
  roster.post('/:membershipId/end',controller.end);
  roster.post('/:membershipId/cancel',controller.cancel);
  router.use('/companies/:companyId/roster',roster);
  router.get('/rider/company-enrollments',verify,authenticate,requireRole('rider'),controller.own);
  router.post('/rider/company-enrollments/claim',verify,authenticate,requireRole('rider'),controller.claim);
  return router;
}
