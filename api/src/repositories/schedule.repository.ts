import type { Pool, PoolClient } from 'pg';
import type { CreateRouteRequest, UpdateRouteRequest, CreateWeeklyTimetableRequest, UpdateWeeklyTimetableRequest,
  ScheduleQuery, DepartureQuery, Route, WeeklyTimetable, Departure, Paginated, GenerationResult, GenerateDeparturesRequest,
  ReassignDepartureRequest } from '../models/schedule.js';
import { createActorTransaction } from './actor-transaction.js';

const windowColumns = ', window_starts_at AS "startsAt", window_ends_at AS "endsAt"';
const routeColumns = 'route_id AS id, version_id AS "routeVersionId", version, line_id AS "lineId", line_name AS "lineName", service_type AS "serviceType", name, description, stops, latest, retirement_locked AS "retirementLocked", retired_at AS "retiredAt"' + windowColumns;
const weeklyColumns = 'id, route_id AS "routeId", route_version_id AS "routeVersionId", route_version AS "routeVersion", route_name AS "routeName", bus_id AS "busId", driver_id AS "driverId", weekdays, stop_times AS "stopTimes", retired_at AS "retiredAt", needs_review AS "needsReview", retirement_locked AS "retirementLocked"' + windowColumns;
const departureColumns = 'id, timetable_id AS "timetableId", route_id AS "routeId", route_version_id AS "routeVersionId", route_version AS "routeVersion", route_name AS "routeName", service_date AS "serviceDate", scheduled_start_at AS "scheduledStartAt", scheduled_end_at AS "scheduledEndAt", status, bus_id AS "busId", driver_id AS "driverId", stops' + windowColumns;
const lifecycle = ", CASE WHEN retired_at IS NULL THEN 'active' ELSE 'retired' END AS status";
const statusWhere = "($2='all' OR ($2='active' AND retired_at IS NULL) OR ($2='retired' AND retired_at IS NOT NULL))";

async function paginate<T>(client: PoolClient, columns: string, source: string, where: string, args: unknown[],
  query: {page:number;pageSize:number}, order: string): Promise<Paginated<T>> {
  const {rows: count} = await client.query<{total:string}>('SELECT count(*) AS total FROM '+source+' WHERE '+where,args);
  const {rows} = await client.query('SELECT '+columns+' FROM '+source+' WHERE '+where+' ORDER BY '+order+
    ' LIMIT $'+(args.length+1)+' OFFSET $'+(args.length+2),[...args,query.pageSize,(query.page-1)*query.pageSize]);
  return {items:rows as T[],total:Number(count[0].total),page:query.page,pageSize:query.pageSize};
}
async function one<T>(client: PoolClient, columns:string, source:string, where:string, args:unknown[]): Promise<T|null> {
  const {rows}=await client.query('SELECT '+columns+' FROM '+source+' WHERE '+where,args);
  return (rows[0] as T | undefined) ?? null;
}
const routeSource='ev_ferry.configured_route_version_records($1)';
const weeklySource='ev_ferry.configured_weekly_timetable_records($1)';
const departureSource='ev_ferry.configured_departure_records($1)';
const findRoute=(c:PoolClient,id:string,company?:string)=>one<Route>(c,routeColumns+lifecycle,routeSource,'route_id=$2 AND latest',[company??null,id]);
const findWeekly=(c:PoolClient,id:string,company?:string)=>one<WeeklyTimetable>(c,weeklyColumns+lifecycle,weeklySource,'id=$2',[company??null,id]);
const findDeparture=(c:PoolClient,id:string,company?:string)=>one<Departure>(c,departureColumns,departureSource,'id=$2',[company??null,id]);

export function createScheduleRepository(database:Pool) {
  const withActor=createActorTransaction(database);
  return {
    listRoutes(actor:string,q:ScheduleQuery) {
      return withActor(actor,c=>paginate<Route>(c,routeColumns+lifecycle,routeSource,
        'latest AND '+statusWhere+" AND (strpos(lower(name),lower($3))>0 OR strpos(lower(line_name),lower($3))>0) AND ($4::uuid IS NULL OR line_id=$4) AND ($5::text IS NULL OR service_type=$5)",
        [q.companyId??null,q.status,q.search,q.lineId??null,q.serviceType??null],q,'lower(name), route_id'),true);
    },
    getRoute(actor:string,id:string,company?:string) { return withActor(actor,c=>findRoute(c,id,company),true); },
    routeVersions(actor:string,id:string,company?:string) {
      return withActor(actor,async c=>{
        const {rows}=await c.query('SELECT '+routeColumns+lifecycle+' FROM '+routeSource+' WHERE route_id=$2 ORDER BY version DESC',[company??null,id]);
        return rows as Route[];
      },true);
    },
    retireRouteVersion(actor:string,id:string,versionId:string) {
      return withActor(actor,async c=>(await c.query<{ok:boolean}>('SELECT ev_ferry.retire_managed_route_version($1,$2) AS ok',[id,versionId])).rows[0].ok);
    },
    createRoute(actor:string,input:CreateRouteRequest) {
      return withActor(actor,async c=>{
        const {rows}=await c.query<{id:string}>('SELECT ev_ferry.create_managed_route($1,$2,$3,$4,$5,$6,$7) AS id',
          [input.lineId,input.serviceType,input.name,input.description??null,input.stops.map(s=>s.stopId),input.startsAt,input.endsAt]);
        return findRoute(c,rows[0].id);
      });
    },
    updateRoute(actor:string,id:string,input:UpdateRouteRequest) {
      return withActor(actor,async c=>{
        const {rows}=await c.query<{changed:boolean}>('SELECT ev_ferry.update_managed_route($1,$2::jsonb) AS changed',[id,JSON.stringify(input)]);
        return rows[0].changed?findRoute(c,id):null;
      });
    },
    retireRoute(actor:string,id:string) {
      return withActor(actor,async c=>(await c.query<{ok:boolean}>('SELECT ev_ferry.retire_managed_route($1) AS ok',[id])).rows[0].ok);
    },
    listTimetables(actor:string,q:ScheduleQuery) {
      return withActor(actor,c=>paginate<WeeklyTimetable>(c,weeklyColumns+lifecycle,weeklySource,
        statusWhere+" AND strpos(lower(route_name),lower($3))>0 AND ($4::uuid IS NULL OR route_id=$4)",
        [q.companyId??null,q.status,q.search,q.routeId??null],q,'lower(route_name), id'),true);
    },
    getTimetable(actor:string,id:string,company?:string) {return withActor(actor,c=>findWeekly(c,id,company),true);},
    saveTimetable(actor:string,id:string|null,input:CreateWeeklyTimetableRequest|UpdateWeeklyTimetableRequest) {
      return withActor(actor,async c=>{
        const {rows}=await c.query<{id:string|null}>('SELECT ev_ferry.save_configured_weekly_timetable($1,$2::jsonb) AS id',[id,JSON.stringify(input)]);
        return rows[0].id?findWeekly(c,rows[0].id):null;
      });
    },
    retireTimetable(actor:string,id:string) {
      return withActor(actor,async c=>(await c.query<{ok:boolean}>('SELECT ev_ferry.retire_weekly_timetable($1) AS ok',[id])).rows[0].ok);
    },
    generate(actor:string,id:string,input:GenerateDeparturesRequest) {
      return withActor(actor,async c=>(await c.query<{results:GenerationResult[]|null}>('SELECT ev_ferry.generate_configured_weekly_departures($1,$2,$3) AS results',[id,input.startDate,input.endDate])).rows[0].results);
    },
    listDepartures(actor:string,q:DepartureQuery) {
      return withActor(actor,c=>paginate<Departure>(c,departureColumns,departureSource,
        "($2='all' OR status=$2) AND strpos(lower(route_name),lower($3))>0 AND ($4::uuid IS NULL OR route_id=$4) AND ($5::uuid IS NULL OR timetable_id=$5) AND ($6::date IS NULL OR service_date::date >= $6) AND ($7::date IS NULL OR service_date::date <= $7)",
        [q.companyId??null,q.status,q.search,q.routeId??null,q.timetableId??null,q.startDate??null,q.endDate??null],q,'scheduled_start_at, id'),true);
    },
    getDeparture(actor:string,id:string,company?:string) {return withActor(actor,c=>findDeparture(c,id,company),true);},
    reassign(actor:string,id:string,input:ReassignDepartureRequest) {
      return withActor(actor,async c=>{
        if (!await findDeparture(c,id)) return null;
        await c.query('SELECT ev_ferry.replace_departure_assignment($1,$2,$3)',[id,input.busId,input.driverId]);
        return findDeparture(c,id);
      });
    },
    cancel(actor:string,id:string) {
      return withActor(actor,async c=>{
        if (!await findDeparture(c,id)) return null;
        await c.query('SELECT ev_ferry.cancel_departure($1)',[id]);
        return findDeparture(c,id);
      });
    },
    publish(actor:string,id:string,regularSeats:number) {
      return withActor(actor,async c=>{
        if (!await findDeparture(c,id)) return null;
        await c.query('SELECT ev_ferry.publish_departure($1,$2)',[id,regularSeats]);
        return findDeparture(c,id);
      });
    },
  };
}
