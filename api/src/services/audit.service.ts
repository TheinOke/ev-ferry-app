import type { ListAuditEventsQuery } from '../models/audit.js';
import type { createAuditRepository } from '../repositories/audit.repository.js';
export function createAuditService(repository:ReturnType<typeof createAuditRepository>) {
  return {
    list(actor:string,query:ListAuditEventsQuery){return repository.list(actor,query);},
    get(actor:string,id:string){return repository.get(actor,id);},
    resources(actor:string){return repository.resources(actor);},
  };
}
