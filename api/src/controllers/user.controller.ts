import type { RequestHandler, Response } from 'express';
import { UserError, type createUserService } from '../services/user.service.js';

function respondToError(response:Response,error:unknown) {
  if(error instanceof UserError){response.status(error.status).json({error:error.message});return;}
  const db=error as {code?:string;constraint?:string;message?:string};
  if(db.code==='42501')response.status(403).json({error:'User administration requires Root access'});
  else if(db.code==='23505'&&db.constraint==='accounts_live_phone')response.status(409).json({error:'An account with this phone number already exists'});
  else if(db.code==='23514'||db.code==='P0001')response.status(409).json({error:db.message??'Account state conflict'});
  else if(db.code==='22023')response.status(400).json({error:db.message??'Invalid user request'});
  else response.status(503).json({error:'User administration is temporarily unavailable'});
}
export function createUserController(service:ReturnType<typeof createUserService>) {
  const handle=(operation:(locals:Response['locals'])=>Promise<unknown>|unknown,status=200):RequestHandler=>
    async (_req,res)=>{
      try{
        const data=await operation(res.locals);
        if(status===204){res.status(204).end();return;}
        if(status===201&&data&&typeof data==='object'&&'id' in data)res.location('/users/'+data.id);
        res.status(status).json(data);
      }catch(error){respondToError(res,error);}
    };
  return {
    roles:handle(()=>service.roles()),
    list:handle(l=>service.list(l.accountAccess.sub,l.userQuery)),
    get:handle(l=>service.get(l.accountAccess.sub,l.userId)),
    create:handle(l=>service.create(l.accountAccess.sub,l.userBody),201),
    update:handle(l=>service.update(l.accountAccess.sub,l.userId,l.userBody.fullName)),
    changePhone:handle(l=>service.changePhone(l.accountAccess.sub,l.userId,l.userBody.phone)),
    updateAccess:handle(l=>service.updateAccess(l.accountAccess.sub,l.userId,l.userBody)),
    updateStatus:handle(l=>service.updateStatus(l.accountAccess.sub,l.userId,l.userBody.status)),
    revokeSessions:handle(l=>service.revokeSessions(l.accountAccess.sub,l.userId),204),
  };
}
