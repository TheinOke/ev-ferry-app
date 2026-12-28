import type { Request,RequestHandler,Response } from 'express';
import { body,id,phone,requiredText,RiderRequestError } from '../middleware/rider-validation.js';
import { rosterInput,rosterQuery,serviceDate } from '../middleware/company-roster-validation.js';
import type { createCompanyRosterService } from '../services/company-roster.service.js';

function handle(operation:(req:Request,res:Response)=>Promise<unknown>,status=200):RequestHandler {
  return async(req,res)=>{
    try {
      const result=await operation(req,res);
      if(result===null)throw new RiderRequestError(404,'Enrollment or verification request is outside the selected company');
      if(result&&typeof result==='object'&&'status' in result&&result.status==='limited')throw new RiderRequestError(429,'Wait before requesting another verification code');
      res.status(status).json(result);
    } catch(error) {
      if(error instanceof RiderRequestError){res.status(error.status).json({error:error.message});return;}
      const db=error as {code?:string;message?:string;constraint?:string};
      if(db.code==='42501')res.status(403).json({error:'Company access is forbidden'});
      else if(db.code==='23P01')res.status(409).json({code:'enrollment_conflict',error:'An overlapping company enrollment already exists'});
      else if(db.message?.includes('rider booking restriction'))res.status(409).json({code:'rider_restricted',error:'The rider must contact Rider Support to resolve booking access before company enrollment.'});
      else if(['23505','23514','P0001'].includes(db.code??''))res.status(409).json({error:db.message??'Enrollment state conflict'});
      else if(['22023','22P02','22007'].includes(db.code??''))res.status(400).json({error:'Invalid enrollment request'});
      else res.status(503).json({error:'Company roster is temporarily unavailable'});
    }
  };
}
export function createCompanyRosterController(service:ReturnType<typeof createCompanyRosterService>) {
  const actor=(res:Response)=>res.locals.accountAccess.sub as string;
  const company=(req:Request)=>id(req.params.companyId);
  const member=(req:Request)=>id(req.params.membershipId);
  return {
    list:handle((req,res)=>service.list(actor(res),company(req),rosterQuery(req))),
    get:handle((req,res)=>service.get(actor(res),company(req),member(req))),
    history:handle((req,res)=>service.history(actor(res),company(req),member(req))),
    create:handle((req,res)=>{const input=body(req,['employeeName','phone','startsOn','lastServiceDay']);return service.create(actor(res),company(req),rosterInput(input),phone(input.phone));},201),
    edit:handle((req,res)=>service.edit(actor(res),company(req),member(req),rosterInput(body(req,['employeeName','startsOn','lastServiceDay'])))),
    correctPhone:handle((req,res)=>{const input=body(req,['phone','reason']);return service.correctPhone(actor(res),company(req),member(req),phone(input.phone),requiredText(input.reason,'Reason'));}),
    phoneChange:handle((req,res)=>service.phoneChange(actor(res),company(req),member(req),phone(body(req,['newPhone']).newPhone)),201),
    challenge:handle((req,res)=>service.challenge(actor(res),company(req),id(req.params.challengeId))),
    resend:handle((req,res)=>service.resend(actor(res),company(req),id(req.params.challengeId)),201),
    endPreview:handle((req,res)=>service.endPreview(actor(res),company(req),member(req),serviceDate(req.query.firstIneligibleDate))),
    end:handle((req,res)=>{const input=body(req,['firstIneligibleDate','reason']);return service.end(actor(res),company(req),member(req),serviceDate(input.firstIneligibleDate),requiredText(input.reason,'Reason'));}),
    cancel:handle((req,res)=>service.cancel(actor(res),company(req),member(req),requiredText(body(req,['reason']).reason,'Reason'))),
    own:handle(async(_req,res)=>({items:await service.own(actor(res))})),
    claim:handle((_req,res)=>service.claim(actor(res))),
  };
}
