import type { Request,RequestHandler,Response } from 'express';
import { body,id,phone,requiredText,RiderRequestError } from '../middleware/rider-validation.js';
import { rosterInput,rosterQuery,serviceDate } from '../middleware/company-roster-validation.js';
import type { createCompanyRosterService } from '../services/company-roster.service.js';
import type { RosterBatchRow } from '../models/company-roster.js';

function describeError(error:unknown):{status:number;code?:string;error:string}{
  if(error instanceof RiderRequestError)return {status:error.status,error:error.message};
  const db=error as {code?:string;message?:string;constraint?:string};
  if(db.code==='42501')return {status:403,error:'Company access is forbidden'};
  if(db.code==='23P01')return {status:409,code:'enrollment_conflict',error:'An overlapping company enrollment already exists'};
  if(db.message?.includes('rider booking restriction'))return {status:409,code:'rider_restricted',error:'The rider must contact Rider Support to resolve booking access before company enrollment.'};
  if(['23505','23514','P0001'].includes(db.code??''))return {status:409,error:db.message??'Enrollment state conflict'};
  if(['22023','22P02','22007'].includes(db.code??''))return {status:400,error:'Invalid enrollment request'};
  return {status:503,error:'Company roster is temporarily unavailable'};
}

function handle(operation:(req:Request,res:Response)=>Promise<unknown>,status=200):RequestHandler {
  return async(req,res)=>{
    try {
      const result=await operation(req,res);
      if(result===null)throw new RiderRequestError(404,'Enrollment or verification request is outside the selected company');
      if(result&&typeof result==='object'&&'status' in result&&result.status==='limited')throw new RiderRequestError(429,'Wait before requesting another verification code');
      res.status(status).json(result);
    } catch(error) {
      const {status:failureStatus,...payload}=describeError(error);
      res.status(failureStatus).json(payload);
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
    batch:handle(async(req,res)=>{
      const {rows}=body(req,['rows']);
      if(!Array.isArray(rows)||rows.length<1||rows.length>200)throw new RiderRequestError(400,'Provide between 1 and 200 employee rows');
      const seen=new Set<number>(),valid:RosterBatchRow[]=[];
      const items:Array<{rowNumber:number;status:'registered'|'failed';membershipId?:string;error?:string;code?:string}>=[];
      for(const raw of rows){
        if(!raw||typeof raw!=='object'||!Number.isSafeInteger(raw.rowNumber)||raw.rowNumber<2||seen.has(raw.rowNumber))
          throw new RiderRequestError(400,'Each row must have a unique spreadsheet row number of 2 or greater');
        const rowNumber=raw.rowNumber as number;
        seen.add(rowNumber);
        try{
          if(Object.keys(raw).some(key=>!['rowNumber','employeeName','phone','startsOn','lastServiceDay'].includes(key)))
            throw new RiderRequestError(400,'Unexpected employee fields');
          valid.push({rowNumber,...rosterInput(raw),phone:phone(raw.phone)});
        }catch(error){const failure=describeError(error);items.push({rowNumber,status:'failed',error:failure.error,code:failure.code});}
      }
      const results=await service.registerBatch(actor(res),company(req),valid);
      for(const result of results){
        if(result.member)items.push({rowNumber:result.rowNumber,status:'registered',membershipId:result.member.membershipId});
        else{const failure=describeError(result.error);items.push({rowNumber:result.rowNumber,status:'failed',error:failure.error,code:failure.code});}
      }
      items.sort((a,b)=>a.rowNumber-b.rowNumber);
      const registered=items.filter(row=>row.status==='registered').length;
      return {items,registered,failed:items.length-registered};
    }),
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
