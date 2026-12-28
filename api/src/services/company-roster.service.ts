import type { createCompanyRosterRepository } from '../repositories/company-roster.repository.js';
import type { createRiderService } from './rider.service.js';
import type { CompanyRosterMember,RosterBatchRow } from '../models/company-roster.js';

export function createCompanyRosterService(repository:ReturnType<typeof createCompanyRosterRepository>,identity:ReturnType<typeof createRiderService>) {
  return {
    ...repository,
    async registerBatch(actor:string,company:string,rows:RosterBatchRow[]) {
      const results:Array<{rowNumber:number;member?:CompanyRosterMember;error?:unknown}>=[];
      // Each employee uses the existing independently authorized registration transaction.
      for(const {rowNumber,phone,...input} of rows){
        try{results.push({rowNumber,member:await repository.create(actor,company,input,phone)});}
        catch(error){results.push({rowNumber,error});}
      }
      return results;
    },
    phoneChange(actor:string,company:string,membership:string,phone:string) {
      return identity.issueChallenge(actor,{purpose:'change_rider_phone',companyId:company,membershipId:membership,phone});
    },
    resend(actor:string,company:string,previous:string) {
      return identity.issueChallenge(actor,{purpose:'change_rider_phone',companyId:company,previous});
    },
  };
}
