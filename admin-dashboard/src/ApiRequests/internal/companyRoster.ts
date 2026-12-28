import type { CompanyRosterList,CompanyRosterMember,RosterBatchRow,RosterBatchResult,RosterEndPreview,RosterEvent,RosterMemberInput } from '../../Models/CompanyRoster';
import type { RiderChallenge } from '../../Models/Rider';
import { requestApi } from './request';

const base=(company:string)=>'/companies/'+encodeURIComponent(company)+'/roster';
const member=(company:string,id:string)=>base(company)+'/'+encodeURIComponent(id);
async function request<T>(token:string,path:string,method='GET',body?:object):Promise<T>{
  return (await requestApi(path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined})).json();
}
export const getCompanyRoster=(token:string,company:string,query:URLSearchParams)=>request<CompanyRosterList>(token,base(company)+'?'+query);
export const getRosterMember=(token:string,company:string,id:string)=>request<CompanyRosterMember>(token,member(company,id));
export const getRosterHistory=(token:string,company:string,id:string)=>request<RosterEvent[]>(token,member(company,id)+'/history');
export const registerEmployee=(token:string,company:string,input:RosterMemberInput&{phone:string})=>request<CompanyRosterMember>(token,base(company),'POST',input);
export const registerEmployeesBatch=(token:string,company:string,rows:RosterBatchRow[])=>request<RosterBatchResult>(token,base(company)+'/batch','POST',{rows});
export const editEmployee=(token:string,company:string,id:string,input:RosterMemberInput)=>request<CompanyRosterMember>(token,member(company,id),'PATCH',input);
export const correctPendingPhone=(token:string,company:string,id:string,phone:string,reason:string)=>request<CompanyRosterMember>(token,member(company,id)+'/pending-phone','PATCH',{phone,reason});
export const initiateEmployeePhoneChange=(token:string,company:string,id:string,newPhone:string)=>request<RiderChallenge>(token,member(company,id)+'/phone-change','POST',{newPhone});
export const getEmployeeChallenge=(token:string,company:string,id:string)=>request<RiderChallenge>(token,base(company)+'/identity-challenges/'+encodeURIComponent(id));
export const resendEmployeeChallenge=(token:string,company:string,id:string)=>request<RiderChallenge>(token,base(company)+'/identity-challenges/'+encodeURIComponent(id)+'/resend','POST',{});
export const previewEnrollmentEnd=(token:string,company:string,id:string,date:string)=>request<RosterEndPreview>(token,member(company,id)+'/end-preview?firstIneligibleDate='+encodeURIComponent(date));
export const endEnrollment=(token:string,company:string,id:string,firstIneligibleDate:string,reason:string)=>request<CompanyRosterMember>(token,member(company,id)+'/end','POST',{firstIneligibleDate,reason});
export const cancelEnrollment=(token:string,company:string,id:string,reason:string)=>request<CompanyRosterMember>(token,member(company,id)+'/cancel','POST',{reason});
