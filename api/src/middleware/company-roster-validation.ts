import type { Request } from 'express';
import { parseCollectionQuery } from './collection-query.js';
import { RiderRequestError, requiredText } from './rider-validation.js';
import type { CompanyRosterQuery, RosterMemberInput } from '../models/company-roster.js';

export function serviceDate(value:unknown) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))
     ||new Date(value).toISOString().slice(0,10)!==value||value.startsWith('0000')) {
    throw new RiderRequestError(400,'Provide a valid service date in YYYY-MM-DD format');
  }
  return value;
}
export function rosterInput(input:Record<string,unknown>):RosterMemberInput {
  const employeeName=requiredText(input.employeeName,'Employee name');
  const startsOn=serviceDate(input.startsOn);
  const lastServiceDay=input.lastServiceDay===null?null:serviceDate(input.lastServiceDay);
  if(lastServiceDay!==null&&lastServiceDay<startsOn)throw new RiderRequestError(400,'Last service day must be on or after start');
  return {employeeName,startsOn,lastServiceDay};
}
export function rosterQuery(request:Request):CompanyRosterQuery {
  const base=parseCollectionQuery({...request.query,status:'all'});
  const {enrollmentStatus,onboardingStatus,effectiveOn}=request.query;
  if(!base||(enrollmentStatus!==undefined&&(typeof enrollmentStatus!=='string'||!['active','upcoming','ended','cancelled'].includes(enrollmentStatus)))
    ||(onboardingStatus!==undefined&&(typeof onboardingStatus!=='string'||!['pending_verification','linked','account_unavailable'].includes(onboardingStatus))))
    throw new RiderRequestError(400,'Invalid roster filters');
  return {...base,enrollmentStatus:enrollmentStatus as CompanyRosterQuery['enrollmentStatus'],
    onboardingStatus:onboardingStatus as CompanyRosterQuery['onboardingStatus'],effectiveOn:effectiveOn===undefined?undefined:serviceDate(effectiveOn)};
}
