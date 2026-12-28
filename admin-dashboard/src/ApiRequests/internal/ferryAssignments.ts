import type {AssignmentDeparture,AssignmentDirectory,AssignmentEvent,AssignmentInput,AssignmentMember,AssignmentPreview,AssignmentWindow,CommuteKind,FerryAssignment,PlannedAssignmentDeparture} from '../../Models/FerryAssignment';
import {requestApi} from './request';
const base=(company:string)=>'/companies/'+encodeURIComponent(company)+'/assignments';
const detail=(company:string,id:string)=>base(company)+'/'+encodeURIComponent(id);
async function request<T>(token:string,path:string,method='GET',body?:object):Promise<T>{
  return (await requestApi(path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined})).json();
}
export const getAssignmentDirectory=(token:string,company:string,query:URLSearchParams)=>request<AssignmentDirectory>(token,base(company)+'?'+query);
export const getAssignmentMember=(token:string,company:string,membership:string)=>request<AssignmentMember>(token,base(company)+'/members/'+encodeURIComponent(membership));
export const getAssignmentOptions=(token:string,company:string,kind:CommuteKind)=>request<{items:AssignmentWindow[]}>(token,base(company)+'/options?kind='+kind);
export const getCompatibleDepartures=(token:string,company:string,window:string,pickup:string,dropoff:string,date:string)=>request<{items:AssignmentDeparture[];planned:PlannedAssignmentDeparture[]}>(token,
  base(company)+'/compatible-departures?'+new URLSearchParams({serviceWindowId:window,pickupStopId:pickup,dropoffStopId:dropoff,serviceDate:date}));
export const getAssignmentHistory=(token:string,company:string,id:string)=>request<AssignmentEvent[]>(token,detail(company,id)+'/history');
export const createAssignment=(token:string,company:string,membershipId:string,input:AssignmentInput)=>request<FerryAssignment>(token,base(company),'POST',{membershipId,...input});
export const previewAssignmentChange=(token:string,company:string,id:string,effectiveOn:string)=>request<AssignmentPreview>(token,detail(company,id)+'/change-preview?effectiveOn='+encodeURIComponent(effectiveOn));
export const replaceAssignment=(token:string,company:string,id:string,{startsOn,...input}:AssignmentInput,reason:string)=>request<FerryAssignment>(token,detail(company,id)+'/replace','POST',{...input,effectiveOn:startsOn,reason});
export const endAssignment=(token:string,company:string,id:string,firstIneligibleDate:string,reason:string)=>request<FerryAssignment>(token,detail(company,id)+'/end','POST',{firstIneligibleDate,reason});
export const cancelAssignment=(token:string,company:string,id:string,reason:string)=>request<FerryAssignment>(token,detail(company,id)+'/cancel','POST',{reason});
