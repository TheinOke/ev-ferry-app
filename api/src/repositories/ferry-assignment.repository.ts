import type { Pool } from 'pg';
import type { CommuteKind,FerryAssignmentInput,FerryAssignmentQuery } from '../models/ferry-assignment.js';
import { createActorTransaction } from './actor-transaction.js';

export function createFerryAssignmentRepository(pool:Pool) {
  const withActor=createActorTransaction(pool);
  async function run(actor:string,sql:string,params:unknown[],readOnly=true) {
    return withActor(actor,async client=>(await client.query<{result:unknown}>(sql,params)).rows[0].result,readOnly);
  }
  return {
    list(actor:string,company:string,query:FerryAssignmentQuery) {
      return withActor(actor,async client=>{
        const filters=[company,query.serviceDate,query.search,query.lineId??null,query.assignmentStatus??null,query.onboardingStatus??null];
        const where=`WHERE ($3='' OR strpos(lower(profile->>'employeeName'),lower($3))>0 OR strpos(profile->>'phone',$3)>0)
          AND ($4::text IS NULL OR profile->'morning'->>'lineId'=$4 OR profile->'evening'->>'lineId'=$4)
          AND ($5::text IS NULL OR
            ($5='assigned' AND (profile->>'morning' IS NOT NULL OR profile->>'evening' IS NOT NULL)) OR
            ($5='morning_unassigned' AND profile->>'morning' IS NULL) OR
            ($5='evening_unassigned' AND profile->>'evening' IS NULL) OR
            ($5='unassigned' AND profile->>'morning' IS NULL AND profile->>'evening' IS NULL))
          AND ($6::text IS NULL OR profile->>'onboardingStatus'=$6)`;
        const {rows:count}=await client.query<{total:string}>('SELECT count(*) AS total FROM ev_ferry.company_assignment_records($1,$2) '+where,filters);
        const {rows}=await client.query<{profile:unknown}>(`SELECT profile FROM ev_ferry.company_assignment_records($1,$2) ${where}
          ORDER BY lower(profile->>'employeeName'),id LIMIT $7 OFFSET $8`,[...filters,query.pageSize,(query.page-1)*query.pageSize]);
        const {rows:summary}=await client.query(`SELECT count(*) FILTER(WHERE profile->>'morning' IS NOT NULL)::int AS morning,
          count(*) FILTER(WHERE profile->>'evening' IS NOT NULL)::int AS evening,
          count(*) FILTER(WHERE profile->>'morning' IS NULL OR profile->>'evening' IS NULL)::int AS missing
          FROM ev_ferry.company_assignment_records($1,$2)`,[company,query.serviceDate]);
        return {items:rows.map(row=>row.profile),page:query.page,pageSize:query.pageSize,total:Number(count[0].total),summary:summary[0],serviceDate:query.serviceDate};
      },true);
    },
    options:(actor:string,company:string,kind:CommuteKind,line?:string)=>run(actor,'SELECT ev_ferry.company_assignment_options($1,$2,$3) AS result',[company,kind,line??null]),
    departures:(actor:string,company:string,window:string,pickup:string,dropoff:string,day:string)=>run(actor,
      `SELECT jsonb_build_object('items',ev_ferry.company_assignment_departures($1,$2,$3,$4,$5),
       'planned',ev_ferry.company_assignment_planned_departures($1,$2,$3,$4,$5)) AS result`,[company,window,pickup,dropoff,day]),
    member:(actor:string,company:string,membership:string)=>run(actor,'SELECT ev_ferry.company_assignment_member($1,$2) AS result',[company,membership]),
    detail:(actor:string,company:string,assignment:string)=>run(actor,'SELECT ev_ferry.company_assignment_detail($1,$2) AS result',[company,assignment]),
    history:(actor:string,company:string,assignment:string)=>run(actor,'SELECT ev_ferry.company_assignment_history($1,$2) AS result',[company,assignment]),
    create:(actor:string,company:string,membership:string,input:FerryAssignmentInput)=>run(actor,
      'SELECT ev_ferry.create_company_ferry_assignment($1,$2,$3,$4,$5,$6,$7) AS result',
      [company,membership,input.serviceWindowId,input.pickupStopId,input.dropoffStopId,input.startsOn,input.lastServiceDay],false),
    preview:(actor:string,company:string,assignment:string,date:string)=>run(actor,
      'SELECT ev_ferry.company_assignment_change_preview($1,$2,$3) AS result',[company,assignment,date]),
    replace:(actor:string,company:string,assignment:string,input:FerryAssignmentInput,reason:string)=>run(actor,
      'SELECT ev_ferry.replace_company_ferry_assignment($1,$2,$3,$4,$5,$6,$7,$8) AS result',
      [company,assignment,input.serviceWindowId,input.pickupStopId,input.dropoffStopId,input.startsOn,input.lastServiceDay,reason],false),
    end:(actor:string,company:string,assignment:string,date:string,reason:string)=>run(actor,
      'SELECT ev_ferry.end_company_ferry_assignment($1,$2,$3,$4) AS result',[company,assignment,date,reason],false),
    cancel:(actor:string,company:string,assignment:string,reason:string)=>run(actor,
      'SELECT ev_ferry.cancel_company_ferry_assignment($1,$2,$3) AS result',[company,assignment,reason],false),
    own:(actor:string)=>run(actor,'SELECT ev_ferry.own_ferry_assignments() AS result',[]),
  };
}
