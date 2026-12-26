import type { RequestHandler, Response } from 'express';
import { ScheduleError, type createScheduleService } from '../services/schedule.service.js';

function errorResponse(response:Response,error:unknown) {
  if (error instanceof ScheduleError) { response.status(error.status).json({error:error.message}); return; }
  const db=error as {code?:string;message?:string;constraint?:string};
  if (db.code==='42501') response.status(403).json({error:'Schedule access is forbidden'});
  else if (db.code==='23P01') response.status(409).json({error:'Bus or driver has a conflicting departure'});
  else if (['23514','P0001','P0002','23503','23505'].includes(db.code??'')) {
    response.status(409).json({error:db.code==='P0002'?'Departure or assignment is unavailable':db.message??'Schedule conflict'});
  } else response.status(503).json({error:'Schedule management is temporarily unavailable'});
}
export function createScheduleController(service:ReturnType<typeof createScheduleService>) {
  const handler=(operation:(locals:Response['locals'])=>Promise<unknown>,status=200,location?:string):RequestHandler =>
    async (_req,res)=>{
      try{
        const output=await operation(res.locals);
        if (status===204) {res.status(204).end();return;}
        if (location && output && typeof output==='object' && 'id' in output) res.location(location+'/'+output.id);
        res.status(status).json(output);
      }catch(error){errorResponse(res,error);}
    };
  return {
    listRoutes:handler(l=>service.listRoutes(l.accountAccess.sub,l.scheduleQuery)),
    getRoute:handler(l=>service.getRoute(l.accountAccess.sub,l.routeId,l.scheduleQuery.companyId)),
    routeVersions:handler(l=>service.routeVersions(l.accountAccess.sub,l.routeId,l.scheduleQuery.companyId)),
    createRoute:handler(l=>service.createRoute(l.accountAccess.sub,l.scheduleBody),201,'/routes'),
    updateRoute:handler(l=>service.updateRoute(l.accountAccess.sub,l.routeId,l.scheduleBody)),
    retireRouteVersion:handler(l=>service.retireRouteVersion(l.accountAccess.sub,l.routeId,l.versionId),204),
    retireRoute:handler(l=>service.retireRoute(l.accountAccess.sub,l.routeId),204),
    listTimetables:handler(l=>service.listTimetables(l.accountAccess.sub,l.scheduleQuery)),
    getTimetable:handler(l=>service.getTimetable(l.accountAccess.sub,l.timetableId,l.scheduleQuery.companyId)),
    createTimetable:handler(l=>service.createTimetable(l.accountAccess.sub,l.scheduleBody),201,'/weekly-timetables'),
    updateTimetable:handler(l=>service.updateTimetable(l.accountAccess.sub,l.timetableId,l.scheduleBody)),
    retireTimetable:handler(l=>service.retireTimetable(l.accountAccess.sub,l.timetableId),204),
    generate:handler(l=>service.generate(l.accountAccess.sub,l.timetableId,l.scheduleBody)),
    listDepartures:handler(l=>service.listDepartures(l.accountAccess.sub,l.scheduleQuery)),
    getDeparture:handler(l=>service.getDeparture(l.accountAccess.sub,l.departureId,l.scheduleQuery.companyId)),
    reassign:handler(l=>service.reassign(l.accountAccess.sub,l.departureId,l.scheduleBody)),
    cancel:handler(l=>service.cancel(l.accountAccess.sub,l.departureId)),
    publish:handler(l=>service.publish(l.accountAccess.sub,l.departureId,l.scheduleBody.regularSeats??0)),
  };
}
