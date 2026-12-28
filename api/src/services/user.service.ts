import type { CreateUserRequest, ListUsersQuery, RoleListResponse, UpdateUserAccessRequest, UpdateUserStatusRequest, User } from '../models/user.js';
import type { createUserRepository } from '../repositories/user.repository.js';

export class UserError extends Error {
  constructor(readonly status:number,message:string){super(message);}
}
const roleDefinitions:RoleListResponse={items:[
  {role:'root_admin',name:'Root administrator',description:'Full system administration and all companies',assignable:true},
  {role:'dispatcher',name:'Dispatcher',description:'Fleet, routes, timetables and ferry operations',assignable:true},
  {role:'company_hr',name:'Company HR',description:'Assigned company riders and operations',assignable:true},
  {role:'rider_support',name:'Rider Support',description:'Regular rider management and customer service',assignable:true},
  {role:'driver',name:'Driver',description:'Assigned departure operations; derived from driver profile',assignable:false},
  {role:'rider',name:'Rider',description:'Passenger services; derived from rider profile',assignable:false},
]};
function required(user:User|null|'retired'):User {
  if(user==='retired')throw new UserError(409,'A retired account cannot be updated');
  if(!user)throw new UserError(404,'User not found');
  return user;
}
export function createUserService(repository:ReturnType<typeof createUserRepository>) {
  return {
    roles:()=>roleDefinitions,
    list(actor:string,query:ListUsersQuery){
      return repository.list(actor,{search:query.search??'',status:query.status??'all',role:query.role,companyId:query.companyId,
        page:query.page??1,pageSize:query.pageSize??25});
    },
    async get(actor:string,id:string){return required(await repository.get(actor,id));},
    async create(actor:string,input:CreateUserRequest){return required(await repository.create(actor,input));},
    async update(actor:string,id:string,name:string){return required(await repository.update(actor,id,name));},
    async changePhone(actor:string,id:string,phone:string){return required(await repository.changePhone(actor,id,phone));},
    async updateAccess(actor:string,id:string,input:UpdateUserAccessRequest){return required(await repository.updateAccess(actor,id,input));},
    async updateStatus(actor:string,id:string,status:UpdateUserStatusRequest['status']){return required(await repository.updateStatus(actor,id,status));},
    async revokeSessions(actor:string,id:string){
      if(!await repository.revokeSessions(actor,id))throw new UserError(404,'User not found');
    },
  };
}
