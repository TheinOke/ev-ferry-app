import type { Request, RequestHandler, Response } from 'express';
import { body, directoryQuery, expiry, id, phone, requiredText, RiderRequestError } from '../middleware/rider-validation.js';
import type { RiderIdentityPurpose } from '../models/rider.js';
import type { createRiderService } from '../services/rider.service.js';
function handle(operation: (request: Request, response: Response) => Promise<unknown>, status = 200): RequestHandler {
  return async (request, response) => {
    try {
      const result = await operation(request, response);
      if (result === null) throw new RiderRequestError(404, 'Rider or request is outside your available scope');
      if (result && typeof result === 'object' && 'status' in result && result.status === 'limited') throw new RiderRequestError(429, 'Wait before requesting another verification code');
      if (result && typeof result === 'object' && 'status' in result && result.status === 'unavailable') throw new RiderRequestError(409, 'The identity change cannot be completed');
      response.status(status).json(result);
    } catch (error) {
      if (error instanceof RiderRequestError) { response.status(error.status).json({ error: error.message }); return; }
      const db = error as { code?: string; message?: string };
      if (db.code === '42501') response.status(403).json({ error: 'Role does not permit this action' });
      else if (['23505','23514','23P01','P0001'].includes(db.code ?? '')) response.status(409).json({ error: db.code === '23505' ? 'Phone or identity is already in use' : db.message });
      else if (['22023','22P02','22007'].includes(db.code ?? '')) response.status(400).json({ error: 'Invalid rider request' });
      else response.status(503).json({ error: 'Rider management is temporarily unavailable' });
    }
  };
}

export function createRiderController(service: ReturnType<typeof createRiderService>) {
  const actor = (response: Response) => response.locals.accountAccess.sub as string;
  function registration(request: Request, staff: string | null) {
    const input = body(request,['fullName','phone']);
    return service.issueChallenge(staff,{ purpose:'register_rider', phone:phone(input.phone),fullName:requiredText(input.fullName,'Full name') });
  }
  function verifyChallenge(purpose: RiderIdentityPurpose) {
    return handle(async req => {
      const otp = body(req,['otp']).otp;
      if (typeof otp !== 'string' || !/^\d{6}$/.test(otp)) throw new RiderRequestError(400,'Enter a six-digit OTP');
      const result = await service.verifyChallenge(id(req.params.challengeId),purpose,otp);
      if (!result) throw new RiderRequestError(401,'Invalid or expired verification code');
      return result;
    });
  }
  return {
    list: handle((req,res) => service.list(actor(res), directoryQuery(req))),
    get: handle((req,res) => service.get(actor(res), id(req.params.riderId))),
    edit: handle((req,res) => service.edit(actor(res), id(req.params.riderId), requiredText(body(req,['fullName']).fullName,'Full name'))),
    history: handle((req,res) => service.history(actor(res), id(req.params.riderId))),
    restrict: handle((req,res) => {
      const input = body(req,['reason','expiresAt']);
      return service.restrict(actor(res), id(req.params.riderId), expiry(input.expiresAt), requiredText(input.reason,'Reason'));
    },201),
    lift: handle((req,res) => service.lift(actor(res),id(req.params.riderId),id(req.params.restrictionId),requiredText(body(req,['reason']).reason,'Resolution reason'))),
    registrations: handle(async (_req,res) => ({items:await service.registrations(actor(res))})),
    challenge: handle((req,res) => service.challenge(actor(res),id(req.params.challengeId))),
    assistedRegistration: handle((req,res) => registration(req,actor(res)),201),
    resendAssistedRegistration: handle((req,res) => service.issueChallenge(actor(res),{purpose:'register_rider',previous:id(req.params.challengeId)}),201),
    phoneChange: handle((req,res) => service.issueChallenge(actor(res),{purpose:'change_rider_phone',riderId:id(req.params.riderId),phone:phone(body(req,['newPhone']).newPhone)}),201),
    resendPhoneChange: handle((req,res) => service.issueChallenge(actor(res),{purpose:'change_rider_phone',previous:id(req.params.challengeId)}),201),
    selfRegistration: handle(req => registration(req,null),201),
    resendSelfRegistration: handle(req => service.issueChallenge(null,{purpose:'register_rider',previous:id(req.params.challengeId)}),201),
    verifyRegistration: verifyChallenge('register_rider'),
    verifyPhoneChange: verifyChallenge('change_rider_phone'),
    own: handle((_req,res) => service.own(actor(res))),
  };
}
