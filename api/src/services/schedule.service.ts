import type { createScheduleRepository } from '../repositories/schedule.repository.js';
import type { CreateRouteRequest, UpdateRouteRequest, CreateWeeklyTimetableRequest, UpdateWeeklyTimetableRequest,
  GenerateDeparturesRequest, ReassignDepartureRequest } from '../models/schedule.js';

export class ScheduleError extends Error {
  constructor(readonly status:number,message:string) { super(message); }
}
function required<T>(value:T|null|undefined, label:string):T {
  if (value == null) throw new ScheduleError(404,label+' not found');
  return value;
}
export function createScheduleService(repository:ReturnType<typeof createScheduleRepository>) {
  return {
    listRoutes:repository.listRoutes,
    async getRoute(actor:string,id:string,company?:string) {return required(await repository.getRoute(actor,id,company),'Route');},
    async routeVersions(actor:string,id:string,company?:string) {
      const versions=await repository.routeVersions(actor,id,company);
      if (!versions.length) throw new ScheduleError(404,'Route not found');
      return {items:versions};
    },
    async retireRouteVersion(actor:string,id:string,versionId:string) {
      if (!await repository.retireRouteVersion(actor,id,versionId)) throw new ScheduleError(404,'Route version not found');
    },
    async createRoute(actor:string,input:CreateRouteRequest) {return required(await repository.createRoute(actor,input),'Route');},
    async updateRoute(actor:string,id:string,input:UpdateRouteRequest) {return required(await repository.updateRoute(actor,id,input),'Active route');},
    async retireRoute(actor:string,id:string) {if (!await repository.retireRoute(actor,id)) throw new ScheduleError(404,'Route not found');},
    listTimetables:repository.listTimetables,
    async getTimetable(actor:string,id:string,company?:string) {return required(await repository.getTimetable(actor,id,company),'Timetable');},
    async createTimetable(actor:string,input:CreateWeeklyTimetableRequest) {return required(await repository.saveTimetable(actor,null,input),'Timetable');},
    async updateTimetable(actor:string,id:string,input:UpdateWeeklyTimetableRequest) {return required(await repository.saveTimetable(actor,id,input),'Timetable');},
    async retireTimetable(actor:string,id:string) {if (!await repository.retireTimetable(actor,id)) throw new ScheduleError(404,'Timetable not found');},
    async generate(actor:string,id:string,input:GenerateDeparturesRequest) {
      const results=required(await repository.generate(actor,id,input),'Timetable');
      return {generated:results.filter(r=>r.status==='generated').length,existing:results.filter(r=>r.status==='existing').length,
        skipped:results.filter(r=>r.status==='skipped').length,results};
    },
    listDepartures:repository.listDepartures,
    async getDeparture(actor:string,id:string,company?:string) {return required(await repository.getDeparture(actor,id,company),'Departure');},
    async reassign(actor:string,id:string,input:ReassignDepartureRequest) {return required(await repository.reassign(actor,id,input),'Departure');},
    async cancel(actor:string,id:string) {return required(await repository.cancel(actor,id),'Departure');},
    async publish(actor:string,id:string,regularSeats:number) {return required(await repository.publish(actor,id,regularSeats),'Departure');},
  };
}
