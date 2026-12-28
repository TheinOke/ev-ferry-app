import type { CompanyDetails, CompanyListResponse, CreateCompanyRequest, ListCompaniesQuery, ManagedCompany, UpdateCompanyRequest } from '../../Models/Company';
import { requestApi } from './request';

function auth(token: string) { return { Authorization: `Bearer ${token}` }; }
function jsonOptions(token:string,method:'POST'|'PATCH',body:UpdateCompanyRequest):RequestInit {
  return { method,headers:{...auth(token),'Content-Type':'application/json'},body:JSON.stringify(body) };
}
export async function listManagedCompanies(token:string,query:ListCompaniesQuery,signal?:AbortSignal):Promise<CompanyListResponse> {
  const params=new URLSearchParams();
  if(query.search)params.set('search',query.search);
  if(query.status)params.set('status',query.status);
  if(query.page)params.set('page',String(query.page));
  if(query.pageSize)params.set('pageSize',String(query.pageSize));
  return (await requestApi(`/companies?${params}`,{headers:auth(token),signal})).json();
}
export async function getManagedCompany(token:string,id:string):Promise<CompanyDetails> {
  return (await requestApi(`/companies/${encodeURIComponent(id)}`,{headers:auth(token)})).json();
}
export async function createCompany(token:string,body:CreateCompanyRequest):Promise<ManagedCompany> {
  return (await requestApi('/companies',jsonOptions(token,'POST',body))).json();
}
export async function updateCompany(token:string,id:string,body:UpdateCompanyRequest):Promise<ManagedCompany> {
  return (await requestApi(`/companies/${encodeURIComponent(id)}`,jsonOptions(token,'PATCH',body))).json();
}
export async function retireCompany(token:string,id:string):Promise<void> {
  await requestApi(`/companies/${encodeURIComponent(id)}`,{method:'DELETE',headers:auth(token)});
}
