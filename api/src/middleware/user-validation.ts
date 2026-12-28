import { json, type RequestHandler } from 'express';
import type { CreateUserRequest, ListUsersQuery, StaffRole, UpdateUserAccessRequest, UserRole } from '../models/user.js';
import { uuidPattern } from '../utils/access-token.js';
import { parseCollectionQuery } from './collection-query.js';

const parseJson = json({ limit: '16kb' });
const staffRoles: StaffRole[] = ['root_admin', 'dispatcher', 'company_hr', 'rider_support'];
const roles: UserRole[] = [...staffRoles, 'driver', 'rider'];
const statuses = ['active','inactive','retired','all'];
const phonePattern = /^\+[1-9][0-9]{7,14}$/;
const uuid = (value: unknown): value is string => typeof value === 'string' && value.length===36 && uuidPattern.test(value);
const isObject = (value: unknown): value is Record<string,unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const name = (value: unknown) => typeof value==='string' && value.trim() && !value.includes('\0') ? value.trim() : null;
const phone = (value: unknown) => typeof value==='string' && phonePattern.test(value.trim()) ? value.trim() : null;
function fail(message: string): never { throw new Error(message); }

function accessFields(input: Record<string,unknown>, creating: boolean): UpdateUserAccessRequest {
  const { staffRoles: selected, companyIds } = input;
  if (!Array.isArray(selected) || selected.some(role => !staffRoles.includes(role))
      || new Set(selected).size!==selected.length || (creating && !selected.length)) {
    fail('Select valid, unique staff roles');
  }
  if (!Array.isArray(companyIds) || companyIds.some(id=>!uuid(id))) fail('Provide company IDs as UUIDs');
  const normalizedCompanies=companyIds.map(id=>String(id).toLowerCase());
  if (new Set(normalizedCompanies).size!==normalizedCompanies.length) fail('Select unique companies');
  if (selected.includes('company_hr') !== (normalizedCompanies.length>0)) fail('Company HR requires at least one assigned company');
  return { staffRoles: selected as StaffRole[], companyIds: normalizedCompanies };
}

export const validateUserQuery: RequestHandler = (request,response,next) => {
  const {role,companyId,status}=request.query;
  const base=parseCollectionQuery({...request.query,status:'all'});
  if (!base || (role!==undefined && (typeof role!=='string'||!roles.includes(role as UserRole)))
      || (companyId!==undefined&&!uuid(companyId)) || (status!==undefined&&(typeof status!=='string'||!statuses.includes(status)))) {
    response.status(400).json({error:'Invalid search, role, company, status or pagination'});return;
  }
  response.locals.userQuery={...base,role,companyId,status:status??'all'} as ListUsersQuery;
  next();
};

export const validateUserId: RequestHandler = (request,response,next) => {
  if (!uuid(request.params.userId)) {response.status(400).json({error:'User ID must be a UUID'});return;}
  response.locals.userId=request.params.userId.toLowerCase();
  next();
};

type BodyKind = 'create'|'profile'|'phone'|'access'|'status';
function parseBody(kind: BodyKind,input: Record<string,unknown>) {
  const allowed = {
    create:['fullName','phone','staffRoles','companyIds'],
    profile:['fullName'], phone:['phone'], access:['staffRoles','companyIds'], status:['status'],
  }[kind];
  if (Object.keys(input).some(key=>!allowed.includes(key))) fail('Unexpected request fields');
  if (kind==='create') {
    const fullName=name(input.fullName), registeredPhone=phone(input.phone);
    if (!fullName||!registeredPhone) fail('Full name and an international E.164 phone number are required');
    const result: CreateUserRequest={fullName,phone:registeredPhone,...accessFields(input,true)};
    return result;
  }
  if (kind==='profile') {
    const fullName=name(input.fullName);
    if (!fullName) fail('Full name is required');
    return {fullName};
  }
  if (kind==='phone') {
    const registeredPhone=phone(input.phone);
    if (!registeredPhone) fail('Provide an international E.164 phone number');
    return {phone:registeredPhone};
  }
  if (kind==='access') return accessFields(input,false);
  if (input.status!=='active'&&input.status!=='inactive') fail('Status must be active or inactive');
  return {status:input.status};
}
export function validateUserBody(kind: BodyKind): RequestHandler {
  return (request,response,next)=>parseJson(request,response,(error?:{status?:number})=>{
    if (error) {response.status(error.status??400).json({error:'Invalid JSON request'});return;}
    try {
      if (!isObject(request.body)) fail('Provide a JSON object');
      response.locals.userBody=parseBody(kind,request.body);
      next();
    } catch (reason) {response.status(400).json({error:(reason as Error).message});}
  });
}
