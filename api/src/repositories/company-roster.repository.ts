import type { Pool } from 'pg';
import type { CompanyRosterMember, CompanyRosterQuery, RosterMemberInput } from '../models/company-roster.js';
import { createActorTransaction } from './actor-transaction.js';

export function createCompanyRosterRepository(pool: Pool) {
  const withActor = createActorTransaction(pool);
  async function read<T>(actor: string, sql: string, params: unknown[], readOnly = true) {
    return withActor(actor,async client=>(await client.query<{ result:T }>(sql,params)).rows[0].result,readOnly);
  }
  return {
    list(actor:string, company:string, query:CompanyRosterQuery) {
      return withActor(actor, async client=>{
        const filters=[company,query.search,query.enrollmentStatus??null,query.onboardingStatus??null,query.effectiveOn??null];
        const where=`WHERE ($2='' OR strpos(lower(profile->>'employeeName'),lower($2))>0 OR strpos(profile->>'phone',$2)>0)
          AND ($3::text IS NULL OR profile->>'enrollmentStatus'=$3)
          AND ($4::text IS NULL OR profile->>'onboardingStatus'=$4)
          AND ($5::date IS NULL OR ((profile->>'startsOn')::date<=$5
            AND ((profile->>'lastServiceDay') IS NULL OR (profile->>'lastServiceDay')::date >= $5)))`;
        const {rows:count}=await client.query<{total:string}>('SELECT count(*) AS total FROM ev_ferry.company_roster_records($1) '+where,filters);
        const {rows}=await client.query<{profile:CompanyRosterMember}>(`SELECT profile FROM ev_ferry.company_roster_records($1) ${where}
          ORDER BY (profile->>'startsOn')::date DESC,id LIMIT $6 OFFSET $7`,[...filters,query.pageSize,(query.page-1)*query.pageSize]);
        const {rows:summary}=await client.query<{active:number;pending:number;upcoming:number;ended:number}>(
          `SELECT count(*) FILTER (WHERE profile->>'enrollmentStatus'='active')::int AS active,
           count(*) FILTER (WHERE profile->>'onboardingStatus'='pending_verification' AND profile->>'enrollmentStatus' IN ('active','upcoming'))::int AS pending,
           count(*) FILTER (WHERE profile->>'enrollmentStatus'='upcoming')::int AS upcoming,
           count(*) FILTER (WHERE profile->>'enrollmentStatus'='ended')::int AS ended
           FROM ev_ferry.company_roster_records($1)`,[company]);
        return {items:rows.map(r=>r.profile),page:query.page,pageSize:query.pageSize,total:Number(count[0].total),summary:summary[0]};
      },true);
    },
    get:(actor:string,company:string,member:string)=>read<CompanyRosterMember|null>(actor,'SELECT ev_ferry.company_roster_member($1,$2) AS result',[company,member]),
    history:(actor:string,company:string,member:string)=>read<unknown>(actor,'SELECT ev_ferry.company_roster_history($1,$2) AS result',[company,member]),
    create:(actor:string,company:string,input:RosterMemberInput,phone:string)=>read<CompanyRosterMember>(actor,
      'SELECT ev_ferry.create_company_roster_member($1,$2,$3,$4,$5) AS result',[company,input.employeeName,phone,input.startsOn,input.lastServiceDay],false),
    edit:(actor:string,company:string,member:string,input:RosterMemberInput)=>read<CompanyRosterMember|null>(actor,
      'SELECT ev_ferry.update_company_roster_member($1,$2,$3,$4,$5) AS result',[company,member,input.employeeName,input.startsOn,input.lastServiceDay],false),
    correctPhone:(actor:string,company:string,member:string,phone:string,reason:string)=>read<CompanyRosterMember|null>(actor,
      'SELECT ev_ferry.correct_pending_roster_phone($1,$2,$3,$4) AS result',[company,member,phone,reason],false),
    endPreview:(actor:string,company:string,member:string,date:string)=>read<unknown>(actor,
      'SELECT ev_ferry.company_roster_end_preview($1,$2,$3) AS result',[company,member,date]),
    end:(actor:string,company:string,member:string,date:string,reason:string)=>read<CompanyRosterMember|null>(actor,
      'SELECT ev_ferry.end_company_roster_member($1,$2,$3,$4) AS result',[company,member,date,reason],false),
    cancel:(actor:string,company:string,member:string,reason:string)=>read<CompanyRosterMember|null>(actor,
      'SELECT ev_ferry.cancel_company_roster_member($1,$2,$3) AS result',[company,member,reason],false),
    challenge:(actor:string,company:string,challenge:string)=>read<unknown>(actor,'SELECT ev_ferry.company_roster_challenge($1,$2) AS result',[company,challenge]),
    own:(actor:string)=>read<CompanyRosterMember[]>(actor,'SELECT ev_ferry.own_company_enrollments() AS result',[]),
    claim:(actor:string)=>read<unknown>(actor,'SELECT ev_ferry.claim_own_company_enrollments() AS result',[],false),
  };
}
