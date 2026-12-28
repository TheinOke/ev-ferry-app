import type { Request } from 'express';
import { parseCollectionQuery } from './collection-query.js';
import { serviceDate } from './company-roster-validation.js';
import { id,RiderRequestError } from './rider-validation.js';
import type { CommuteKind,FerryAssignmentInput,FerryAssignmentQuery } from '../models/ferry-assignment.js';

export function yangonDate() {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yangon',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
}
export function commuteKind(value:unknown):CommuteKind {
  if(value!=='morning'&&value!=='evening')throw new RiderRequestError(400,'Choose morning or evening service');
  return value;
}
export function ferryAssignmentInput(input:Record<string,unknown>,replace=false):FerryAssignmentInput {
  const startsOn=serviceDate(replace?input.effectiveOn:input.startsOn);
  const lastServiceDay=input.lastServiceDay===null?null:serviceDate(input.lastServiceDay);
  const pickupStopId=id(input.pickupStopId),dropoffStopId=id(input.dropoffStopId);
  if(pickupStopId===dropoffStopId)throw new RiderRequestError(400,'Pickup and drop-off must be different');
  if(lastServiceDay!==null&&lastServiceDay<startsOn)throw new RiderRequestError(400,'Last service day must be on or after start');
  return {serviceWindowId:id(input.serviceWindowId),pickupStopId,dropoffStopId,startsOn,lastServiceDay};
}
export function ferryAssignmentQuery(request:Request):FerryAssignmentQuery {
  const base=parseCollectionQuery({...request.query,status:'all'});
  const {serviceDate:day,lineId,assignmentStatus,onboardingStatus}=request.query;
  if(!base||(assignmentStatus!==undefined&&(typeof assignmentStatus!=='string'||!['assigned','morning_unassigned','evening_unassigned','unassigned'].includes(assignmentStatus)))
    ||(onboardingStatus!==undefined&&(typeof onboardingStatus!=='string'||!['pending_verification','linked','account_unavailable'].includes(onboardingStatus))))
    throw new RiderRequestError(400,'Invalid assignment filters');
  return {...base,serviceDate:day===undefined?yangonDate():serviceDate(day),lineId:lineId===undefined?undefined:id(lineId),
    assignmentStatus:assignmentStatus as FerryAssignmentQuery['assignmentStatus'],onboardingStatus:onboardingStatus as FerryAssignmentQuery['onboardingStatus']};
}
