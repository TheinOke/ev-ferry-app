import type { createCompanyRosterRepository } from '../repositories/company-roster.repository.js';
import type { createRiderService } from './rider.service.js';

export function createCompanyRosterService(repository:ReturnType<typeof createCompanyRosterRepository>,identity:ReturnType<typeof createRiderService>) {
  return {
    ...repository,
    phoneChange(actor:string,company:string,membership:string,phone:string) {
      return identity.issueChallenge(actor,{purpose:'change_rider_phone',companyId:company,membershipId:membership,phone});
    },
    resend(actor:string,company:string,previous:string) {
      return identity.issueChallenge(actor,{purpose:'change_rider_phone',companyId:company,previous});
    },
  };
}
