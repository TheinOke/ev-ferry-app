import type { AuditEvent, AuditEventListResponse, ListAuditEventsQuery } from '../../Models/AuditEvent';
import { requestApi } from './request';
const auth=(token:string)=>({Authorization:`Bearer ${token}`});
export async function listAuditEvents(token:string,query:ListAuditEventsQuery,signal?:AbortSignal):Promise<AuditEventListResponse> {
  const params=new URLSearchParams();
  for(const [key,value] of Object.entries(query)) if(value!==undefined&&value!=='')params.set(key,String(value));
  return (await requestApi(`/audit-logs?${params}`,{headers:auth(token),signal})).json();
}
export async function getAuditEvent(token:string,id:string,signal?:AbortSignal):Promise<AuditEvent> {
  return (await requestApi(`/audit-logs/${encodeURIComponent(id)}`,{headers:auth(token),signal})).json();
}
export async function getAuditResources(token:string,signal?:AbortSignal):Promise<{resources:string[]}> {
  return (await requestApi('/audit-logs/resources',{headers:auth(token),signal})).json();
}
