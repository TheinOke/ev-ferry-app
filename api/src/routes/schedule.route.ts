import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { createScheduleController } from '../controllers/schedule.controller.js';
import { authenticateAccess, requireRole, verifyBearerToken } from '../middleware/access.js';
import { scheduleBody, scheduleId, scheduleQuery } from '../middleware/schedule-validation.js';
import { createAuthRepository } from '../repositories/auth.repository.js';
import type { AccountAccess } from '../repositories/auth.repository.js';
import { createScheduleRepository } from '../repositories/schedule.repository.js';
import { createScheduleService } from '../services/schedule.service.js';
import { createAccessTokens } from '../utils/access-token.js';

function readScope(allowDriver=false):RequestHandler {
  return (_req,res,next)=>{
    const access:AccountAccess=res.locals.accountAccess;
    const company=res.locals.scheduleQuery.companyId as string|undefined;
    const manages=access.roles.some(role=>role==='root_admin'||role==='dispatcher');
    if (company) {
      if (access.companyAccess.all || access.companyAccess.companyIds.includes(company.toLowerCase())) {next();return;}
    } else if (manages || (allowDriver && access.roles.includes('driver'))) {next();return;}
    res.status(403).json({error:'Select an authorized company or use a permitted role'});
  };
}
export function createScheduleRouter(database:Pool,secret:Buffer):Router {
  const router=Router();
  const auth=createAuthRepository(database);
  const controller=createScheduleController(createScheduleService(createScheduleRepository(database)));
  const authenticate=[verifyBearerToken(createAccessTokens(secret).verify),authenticateAccess(auth.getAccess,auth.isRevoked)];
  const dispatch=requireRole('root_admin','dispatcher');
  const route=Router(), weekly=Router(), departure=Router();
  for(const r of [route,weekly,departure]) r.use(...authenticate);
  route.get('/',scheduleQuery(),readScope(),controller.listRoutes);
  route.get('/:routeId/versions',scheduleId('routeId'),scheduleQuery(),readScope(),controller.routeVersions);
  route.get('/:routeId',scheduleId('routeId'),scheduleQuery(),readScope(),controller.getRoute);
  route.post('/',dispatch,scheduleBody('createRoute'),controller.createRoute);
  route.patch('/:routeId',dispatch,scheduleId('routeId'),scheduleBody('updateRoute'),controller.updateRoute);
  route.delete('/:routeId/versions/:versionId',dispatch,scheduleId('routeId'),scheduleId('versionId'),controller.retireRouteVersion);
  route.delete('/:routeId',dispatch,scheduleId('routeId'),controller.retireRoute);
  weekly.get('/',scheduleQuery(),readScope(),controller.listTimetables);
  weekly.get('/:timetableId',scheduleId('timetableId'),scheduleQuery(),readScope(),controller.getTimetable);
  weekly.post('/',dispatch,scheduleBody('createTimetable'),controller.createTimetable);
  weekly.patch('/:timetableId',dispatch,scheduleId('timetableId'),scheduleBody('updateTimetable'),controller.updateTimetable);
  weekly.delete('/:timetableId',dispatch,scheduleId('timetableId'),controller.retireTimetable);
  weekly.post('/:timetableId/generate',dispatch,scheduleId('timetableId'),scheduleBody('generate'),controller.generate);
  departure.get('/',scheduleQuery(true),readScope(true),controller.listDepartures);
  departure.get('/:departureId',scheduleId('departureId'),scheduleQuery(true),readScope(true),controller.getDeparture);
  departure.patch('/:departureId/assignment',dispatch,scheduleId('departureId'),scheduleBody('reassign'),controller.reassign);
  departure.post('/:departureId/cancel',dispatch,scheduleId('departureId'),controller.cancel);
  departure.post('/:departureId/publish',dispatch,scheduleId('departureId'),scheduleBody('publish'),controller.publish);
  router.use('/routes',route);
  router.use('/weekly-timetables',weekly);
  router.use('/departures',departure);
  return router;
}
