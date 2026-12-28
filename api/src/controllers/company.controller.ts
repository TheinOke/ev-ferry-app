import type { RequestHandler, Response } from 'express';
import { CompanyError, type createCompanyService } from '../services/company.service.js';

function respondToError(response: Response,error: unknown) {
  if (error instanceof CompanyError) { response.status(error.status).json({error:error.message}); return; }
  const db=error as {code?:string;constraint?:string;detail?:string;message?:string}|undefined;
  if (db?.code==='23505' && db.constraint==='companies_active_code') {
    response.status(409).json({error:'An active company with this code already exists'});
  } else if (db?.code==='23514' && db.constraint==='company_has_active_service') {
    let blockers: unknown;
    try { blockers=JSON.parse(db.detail??'null'); } catch { blockers=null; }
    response.status(409).json({error:"Resolve the company's active ferry service before retirement.",blockers});
  } else if (db?.code==='42501') {
    response.status(403).json({error:'Company management requires Root access'});
  } else if (db?.code==='22023') {
    response.status(400).json({error:db.message??'Invalid company request'});
  } else {
    response.status(503).json({error:'Company management is temporarily unavailable'});
  }
}
export function createCompanyController(service: ReturnType<typeof createCompanyService>) {
  const list: RequestHandler=async (_request,response)=>{
    try { response.json(await service.list(response.locals.accountAccess.sub,response.locals.companyQuery)); }
    catch(error){respondToError(response,error);}
  };
  const get: RequestHandler=async (_request,response)=>{
    try { response.json(await service.get(response.locals.accountAccess.sub,response.locals.companyId)); }
    catch(error){respondToError(response,error);}
  };
  const create: RequestHandler=async (_request,response)=>{
    try {
      const company=await service.create(response.locals.accountAccess.sub,response.locals.companyBody);
      response.location(`/companies/${company.id}`).status(201).json(company);
    } catch(error){respondToError(response,error);}
  };
  const update: RequestHandler=async (_request,response)=>{
    try { response.json(await service.update(response.locals.accountAccess.sub,response.locals.companyId,response.locals.companyBody)); }
    catch(error){respondToError(response,error);}
  };
  const retire: RequestHandler=async (_request,response)=>{
    try { await service.retire(response.locals.accountAccess.sub,response.locals.companyId); response.status(204).end(); }
    catch(error){respondToError(response,error);}
  };
  return { list,get,create,update,retire };
}
