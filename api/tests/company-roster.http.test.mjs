import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
const base=process.env.EV_FERRY_TEST_API_URL;
const previewContainer=process.env.EV_FERRY_TEST_API_CONTAINER;
if(!base||!previewContainer)throw new Error('Set isolated API URL and container');
const companyA='34000000-0000-4000-8000-000000000001', companyB='34000000-0000-4000-8000-000000000002';
const path=company=>'/companies/'+company+'/roster';
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yangon',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
async function request(route,status,token,method='GET',body){
 const response=await fetch(base+route,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const data=await response.json();assert.equal(response.status,status,method+' '+route+': '+JSON.stringify(data));return data;
}
async function signIn(phone){
 const {otp}=await request('/auth/sign-in',200,null,'POST',{phone});
 return (await request('/auth/verify-otp',200,null,'POST',{phone,otp})).accessToken;
}
function previewOtp(id){
 const logs=execFileSync('docker',['logs',previewContainer],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
 const event=logs.split(/\r?\n/).filter(line=>line.includes('Rider OTP preview delivery')&&line.includes(id)).at(-1);
 assert.ok(event,'Preview code delivered');return JSON.parse(event.slice(event.indexOf('{'))).otp;
}
test('company roster role isolation, restriction, overlap, pending phone, claim, verification and end',async()=>{
 const hr=await signIn('+12025550622'),other=await signIn('+12025550623'),root=await signIn('+12025550621');
 const support=await signIn('+12025550624'),dispatcher=await signIn('+12025550625'),rider=await signIn('+12025550626');
 await request(path(companyA),401);await request(path(companyA),403,dispatcher);await request(path(companyA),403,support);
 await request(path(companyB),403,hr);await request('/companies',403,hr);
 await request(path('34000000-0000-4000-8000-000000000003'),200,root);
 const {id:riderId}=await request('/rider/me',200,rider);
 const restricted=await request('/customer-service/riders/'+riderId+'/restrictions',201,support,'POST',{reason:'Roster test restriction',expiresAt:null});
 const input={employeeName:'Existing employee',phone:'+12025550626',startsOn:today,lastServiceDay:null};
 const blocked=await request(path(companyA),409,hr,'POST',input);assert.equal(blocked.code,'rider_restricted');
 await request('/customer-service/riders/'+riderId+'/restrictions/'+restricted.activeRestriction.id+'/lift',200,support,'POST',{reason:'Resolved'});
 const m=await request(path(companyA),201,hr,'POST',input);
 assert.equal(m.onboardingStatus,'pending_verification');
 assert.equal((await request(path(companyA),201,hr,'POST',input)).membershipId,m.membershipId);
 await request(path(companyB),409,other,'POST',input);
 const result=await request('/rider/company-enrollments/claim',200,rider,'POST',{});assert.equal(result.linkedCount,1);assert.equal(result.items[0].riderId,riderId);
 const member=path(companyA)+'/'+m.membershipId;
 assert.equal((await request(member,200,hr)).onboardingStatus,'linked');
 await request(path(companyB)+'/'+m.membershipId,404,other);
 await request('/customer-service/riders/'+riderId,404,support);
 await request(member,200,hr,'PATCH',{employeeName:'Company-specific name',startsOn:today,lastServiceDay:null});
 const phoneChange=await request(member+'/phone-change',201,hr,'POST',{newPhone:'+12025550627'});
 assert.equal(phoneChange.otp,undefined);
 assert.equal((await request('/auth/rider-phone-change/'+phoneChange.id+'/verify',200,null,'POST',{otp:previewOtp(phoneChange.id)})).riderId,riderId);
 assert.equal((await request(path(companyA)+'/identity-challenges/'+phoneChange.id,200,hr)).status,'completed');
 await request('/rider/me',401,rider);
 assert.equal((await request(member,200,hr)).phone,'+12025550627');
 const preview=await request(member+'/end-preview?firstIneligibleDate='+today,200,hr);assert.equal(preview.bookings.length,0);
 const ended=await request(member+'/end',200,hr,'POST',{firstIneligibleDate:today,reason:'Employment ended'});
 assert.equal(ended.enrollmentStatus,'cancelled');
 assert.equal((await request('/customer-service/riders/'+riderId,200,support)).id,riderId);
 assert.equal((await request(member,200,hr)).phone,'+12025550626');
 assert.ok((await request(member+'/history',200,hr)).some(event=>event.eventType==='linked_phone_changed'));
 const pending=await request(path(companyA),201,hr,'POST',{employeeName:'New employee',phone:'+12025550628',startsOn:tomorrow,lastServiceDay:null});
 const pendingPath=path(companyA)+'/'+pending.membershipId;
 await request(pendingPath+'/pending-phone',200,hr,'PATCH',{phone:'+12025550629',reason:'Correct typo'});
 const challenge=await request('/auth/rider-registration',201,null,'POST',{fullName:'New employee',phone:'+12025550629'});
 const verified=await request('/auth/rider-registration/'+challenge.id+'/verify',200,null,'POST',{otp:challenge.otp});
 assert.equal((await request(pendingPath,200,hr)).riderId,verified.riderId);
 assert.equal((await request(pendingPath,200,hr)).enrollmentStatus,'upcoming');
 const list=await request(path(companyA)+'?enrollmentStatus=upcoming&search=New',200,hr);assert.equal(list.total,1);
 await request(pendingPath+'/cancel',200,hr,'POST',{reason:'Unused enrollment'});
 assert.equal((await request(pendingPath,200,hr)).enrollmentStatus,'cancelled');
});
