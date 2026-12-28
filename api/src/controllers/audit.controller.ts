import type { RequestHandler, Response } from 'express';
import type { createAuditService } from '../services/audit.service.js';
function unavailable(response:Response,error:unknown) {
  if ((error as {code?:string}|undefined)?.code==='42501') response.status(403).json({error:'Audit Log requires Root access'});
  else response.status(503).json({error:'Audit Log is temporarily unavailable'});
}
export function createAuditController(service:ReturnType<typeof createAuditService>) {
  const list:RequestHandler=async (_request,response)=>{
    try{response.json(await service.list(response.locals.accountAccess.sub,response.locals.auditQuery));}
    catch(error){unavailable(response,error);}
  };
  const get:RequestHandler=async (_request,response)=>{
    try {
      const event=await service.get(response.locals.accountAccess.sub,response.locals.auditId);
      if(!event){response.status(404).json({error:'Audit event not found'});return;}
      response.json(event);
    } catch(error){unavailable(response,error);}
  };
  const resources:RequestHandler=async (_request,response)=>{
    try{response.json(await service.resources(response.locals.accountAccess.sub));}
    catch(error){unavailable(response,error);}
  };
  return {list,get,resources};
}
