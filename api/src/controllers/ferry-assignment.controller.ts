import type { Request,RequestHandler,Response } from 'express';
import { body,id,requiredText,RiderRequestError } from '../middleware/rider-validation.js';
import { serviceDate } from '../middleware/company-roster-validation.js';
import { commuteKind,ferryAssignmentInput,ferryAssignmentQuery,yangonDate } from '../middleware/ferry-assignment-validation.js';
import type { createFerryAssignmentService } from '../services/ferry-assignment.service.js';

function handle(operation:(req:Request,res:Response)=>Promise<unknown>,status=200):RequestHandler{
  return async(req,res)=>{
    try{
      const result=await operation(req,res);
      if(result===null)throw new RiderRequestError(404,'Assignment or enrollment is outside the selected company');
      res.status(status).json(result);
    }catch(error){
      if(error instanceof RiderRequestError){res.status(error.status).json({error:error.message});return;}
      const db=error as {code?:string;message?:string};
      if(db.code==='42501')res.status(403).json({error:'Company access is forbidden'});
      else if(db.code==='23P01')res.status(409).json({code:'commute_assignment_conflict',error:'This employee already has an effective assignment for this commute period. Use Replace assignment or choose another date.'});
      else if(['23505','23514','P0001'].includes(db.code??''))res.status(409).json({error:db.message??'Assignment state conflict'});
      else if(['22023','22P02','22007'].includes(db.code??''))res.status(400).json({error:'Invalid assignment request'});
      else res.status(503).json({error:'Ferry assignments are temporarily unavailable'});
    }
  };
}
export function createFerryAssignmentController(service:ReturnType<typeof createFerryAssignmentService>){
  const actor=(res:Response)=>res.locals.accountAccess.sub as string;
  const company=(req:Request)=>id(req.params.companyId);
  const assignment=(req:Request)=>id(req.params.assignmentId);
  return {
    list:handle((req,res)=>service.list(actor(res),company(req),ferryAssignmentQuery(req))),
    options:handle(async(req,res)=>({items:await service.options(actor(res),company(req),commuteKind(req.query.kind),req.query.lineId===undefined?undefined:id(req.query.lineId))})),
    departures:handle((req,res)=>service.departures(actor(res),company(req),id(req.query.serviceWindowId),id(req.query.pickupStopId),
      id(req.query.dropoffStopId),req.query.serviceDate===undefined?yangonDate():serviceDate(req.query.serviceDate))),
    member:handle((req,res)=>service.member(actor(res),company(req),id(req.params.membershipId))),
    detail:handle((req,res)=>service.detail(actor(res),company(req),assignment(req))),
    history:handle((req,res)=>service.history(actor(res),company(req),assignment(req))),
    create:handle((req,res)=>{const input=body(req,['membershipId','serviceWindowId','pickupStopId','dropoffStopId','startsOn','lastServiceDay']);
      return service.create(actor(res),company(req),id(input.membershipId),ferryAssignmentInput(input));},201),
    preview:handle((req,res)=>service.preview(actor(res),company(req),assignment(req),serviceDate(req.query.effectiveOn))),
    replace:handle((req,res)=>{const input=body(req,['serviceWindowId','pickupStopId','dropoffStopId','effectiveOn','lastServiceDay','reason']);
      return service.replace(actor(res),company(req),assignment(req),ferryAssignmentInput(input,true),requiredText(input.reason,'Reason'));},201),
    end:handle((req,res)=>{const input=body(req,['firstIneligibleDate','reason']);return service.end(actor(res),company(req),assignment(req),serviceDate(input.firstIneligibleDate),requiredText(input.reason,'Reason'));}),
    cancel:handle((req,res)=>service.cancel(actor(res),company(req),assignment(req),requiredText(body(req,['reason']).reason,'Reason'))),
    own:handle(async(_req,res)=>({items:await service.own(actor(res))})),
  };
}
