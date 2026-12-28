import type { Pool, PoolClient } from 'pg';
import type { CreateUserRequest, ListUsersQuery, UpdateUserAccessRequest, UpdateUserStatusRequest, User, UserListResponse } from '../models/user.js';
import { createActorTransaction } from './actor-transaction.js';

interface UserRow {
  id:string; full_name:string; phone:string|null; phone_verified:boolean;
  roles:User['roles']; staff_roles:User['staffRoles']; companies:User['companyAccess']['companies']; all_companies:boolean;
  status:User['status']; driver_id:string|null; rider_id:string|null; created_at:Date; disabled_at:Date|null; retired_at:Date|null;
  self_account:boolean; deactivation_locked:boolean; phone_change_locked:boolean; root_removal_locked:boolean;
}
function toUser(row: UserRow): User {
  return {
    id:row.id,fullName:row.full_name,phone:row.phone,phoneVerified:row.phone_verified,roles:row.roles,staffRoles:row.staff_roles,
    companyAccess:{all:row.all_companies,companies:row.companies},status:row.status,driverId:row.driver_id,riderId:row.rider_id,
    createdAt:row.created_at.toISOString(),disabledAt:row.disabled_at?.toISOString()??null,retiredAt:row.retired_at?.toISOString()??null,
    self:row.self_account,deactivationLocked:row.deactivation_locked,phoneChangeLocked:row.phone_change_locked,rootRemovalLocked:row.root_removal_locked,
  };
}
async function findUser(client:PoolClient,id:string):Promise<User|null> {
  const {rows}=await client.query<UserRow>('SELECT * FROM ev_ferry.managed_user_records() WHERE id=$1',[id]);
  return rows[0]?toUser(rows[0]):null;
}
type UserUpdate = User | 'retired' | null;
type ResolvedQuery=Required<Pick<ListUsersQuery,'search'|'status'|'page'|'pageSize'>>&Pick<ListUsersQuery,'role'|'companyId'>;

export function createUserRepository(database:Pool) {
  const withActor=createActorTransaction(database);
  function mutate(actor:string,id:string,sql:string,args:unknown[]):Promise<UserUpdate> {
    return withActor(actor,async client=>{
      const {rows}=await client.query<{changed:boolean}>(sql,[id,...args]);
      const user=await findUser(client,id);
      if(rows[0].changed)return user;
      return user?.status==='retired'?'retired':null;
    });
  }
  return {
    list(actor:string,query:ResolvedQuery):Promise<UserListResponse> {
      return withActor(actor,async client=>{
        const where=`WHERE ($1='all' OR status=$1)
          AND (strpos(lower(full_name),lower($2))>0 OR strpos(coalesce(phone,''),$2)>0)
          AND ($3::text IS NULL OR $3=ANY(roles))
          AND ($4::uuid IS NULL OR $4=ANY(company_ids))`;
        const filters=[query.status,query.search,query.role??null,query.companyId??null];
        const {rows:count}=await client.query<{total:string}>(`SELECT count(*) AS total FROM ev_ferry.managed_user_records() ${where}`,filters);
        const {rows}=await client.query<UserRow>(`SELECT * FROM ev_ferry.managed_user_records() ${where}
          ORDER BY lower(full_name),full_name,id LIMIT $5 OFFSET $6`,[...filters,query.pageSize,(query.page-1)*query.pageSize]);
        return {items:rows.map(toUser),page:query.page,pageSize:query.pageSize,total:Number(count[0].total)};
      },true);
    },
    get(actor:string,id:string) {return withActor(actor,c=>findUser(c,id),true);},
    create(actor:string,input:CreateUserRequest) {
      return withActor(actor,async c=>{
        const {rows}=await c.query<{id:string}>('SELECT ev_ferry.create_managed_user($1,$2,$3,$4) AS id',
          [input.fullName,input.phone,input.staffRoles,input.companyIds]);
        return findUser(c,rows[0].id);
      });
    },
    update(actor:string,id:string,fullName:string) {
      return mutate(actor,id,'SELECT ev_ferry.update_managed_user_name($1,$2) AS changed',[fullName]);
    },
    changePhone(actor:string,id:string,phone:string) {
      return mutate(actor,id,'SELECT ev_ferry.change_managed_user_phone($1,$2) AS changed',[phone]);
    },
    updateAccess(actor:string,id:string,input:UpdateUserAccessRequest) {
      return mutate(actor,id,'SELECT ev_ferry.update_managed_user_access($1,$2,$3) AS changed',[input.staffRoles,input.companyIds]);
    },
    updateStatus(actor:string,id:string,status:UpdateUserStatusRequest['status']) {
      return mutate(actor,id,'SELECT ev_ferry.update_managed_user_status($1,$2) AS changed',[status]);
    },
    revokeSessions(actor:string,id:string) {
      return withActor(actor,async c=>(await c.query<{changed:boolean}>('SELECT ev_ferry.revoke_managed_user_sessions($1) AS changed',[id])).rows[0].changed);
    },
  };
}
