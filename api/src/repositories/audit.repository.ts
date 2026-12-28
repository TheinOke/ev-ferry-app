import type { Pool } from 'pg';
import type { AuditEvent, AuditEventListResponse, ListAuditEventsQuery } from '../models/audit.js';
import { createActorTransaction } from './actor-transaction.js';

interface AuditRow {
  id:string; actor_account_id:string; actor_name:string|null; resource:string;
  operation:string; record_id:string; occurred_at:Date;
}
const columns='e.id,e.actor_account_id,a.display_name AS actor_name,e.resource,e.operation,e.record_id,e.occurred_at';
const source='FROM ev_ferry.admin_audit_events e LEFT JOIN ev_ferry.accounts a ON a.id=e.actor_account_id';
function toEvent(row:AuditRow):AuditEvent {
  return {id:row.id,actorAccountId:row.actor_account_id,actorName:row.actor_name,resource:row.resource,
    operation:row.operation,recordId:row.record_id,occurredAt:row.occurred_at.toISOString()};
}
export function createAuditRepository(database:Pool) {
  const withActor=createActorTransaction(database);
  return {
    list(actor:string,query:ListAuditEventsQuery):Promise<AuditEventListResponse> {
      return withActor(actor,async client=>{
        const where=`WHERE (strpos(lower(coalesce(a.display_name,'')),lower($1))>0
          OR strpos(lower(e.actor_account_id::text),lower($1))>0 OR strpos(lower(e.record_id),lower($1))>0)
          AND ($2::text IS NULL OR e.resource=$2) AND ($3::text IS NULL OR e.operation=$3)
          AND ($4::uuid IS NULL OR e.actor_account_id=$4)
          AND ($5::date IS NULL OR e.occurred_at>=($5::date::timestamp AT TIME ZONE 'Asia/Yangon'))
          AND ($6::date IS NULL OR e.occurred_at<(($6::date+1)::timestamp AT TIME ZONE 'Asia/Yangon'))`;
        const page=query.page??1, pageSize=query.pageSize??25;
        const filters=[query.search??'',query.resource??null,query.operation??null,query.actorId??null,query.from??null,query.to??null];
        const {rows:counts}=await client.query<{total:string}>(`SELECT count(*) AS total ${source} ${where}`,filters);
        const {rows}=await client.query<AuditRow>(`SELECT ${columns} ${source} ${where}
          ORDER BY e.occurred_at DESC,e.id DESC LIMIT $7 OFFSET $8`,[...filters,pageSize,(page-1)*pageSize]);
        return {items:rows.map(toEvent),page,pageSize,total:Number(counts[0].total)};
      },true);
    },
    get(actor:string,id:string) {
      return withActor(actor,async client=>{
        const {rows}=await client.query<AuditRow>(`SELECT ${columns} ${source} WHERE e.id=$1`,[id]);
        return rows[0]?toEvent(rows[0]):null;
      },true);
    },
    resources(actor:string) {
      return withActor(actor,async client=>{
        const {rows}=await client.query<{resource:string}>('SELECT DISTINCT resource FROM ev_ferry.admin_audit_events ORDER BY resource');
        return {resources:rows.map(row=>row.resource)};
      },true);
    },
  };
}
