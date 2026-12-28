import type { createFerryAssignmentRepository } from '../repositories/ferry-assignment.repository.js';
import type { FerryAssignmentInput } from '../models/ferry-assignment.js';

export function createFerryAssignmentService(repository:ReturnType<typeof createFerryAssignmentRepository>) {
  return {
    ...repository,
    create(actor:string,company:string,membership:string,input:FerryAssignmentInput){
      return repository.create(actor,company,membership,input);
    },
    replace(actor:string,company:string,assignment:string,input:FerryAssignmentInput,reason:string){
      return repository.replace(actor,company,assignment,input,reason);
    },
  };
}
