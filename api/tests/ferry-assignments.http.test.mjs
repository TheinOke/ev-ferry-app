import assert from 'node:assert/strict';
import test from 'node:test';
const base=process.env.EV_FERRY_TEST_API_URL;
if(!base)throw new Error('Set isolated API URL');
const company='38000000-0000-4000-8000-000000000011',foreign='38000000-0000-4000-8000-000000000012',member='38000000-0000-4000-8000-000000000021';
const route='/companies/'+company+'/assignments';
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yangon',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
async function request(path,status,token,method='GET',body){
 const response=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const data=await response.json();assert.equal(response.status,status,method+' '+path+': '+JSON.stringify(data));return data;
}
async function signIn(phone){
 const {otp}=await request('/auth/sign-in',200,null,'POST',{phone});
 return (await request('/auth/verify-otp',200,null,'POST',{phone,otp})).accessToken;
}
test('company ferry assignments routes, compatibility, overlap, replacement, own and history',async()=>{
 const hr=await signIn('+12025550522'),other=await signIn('+12025550523'),dispatcher=await signIn('+12025550524'),support=await signIn('+12025550525'),rider=await signIn('+12025550526');
 await request(route,401);await request(route,403,dispatcher);await request(route,403,support);await request(route,403,other);
 const {items:windows}=await request(route+'/options?kind=morning',200,hr);assert.equal(windows.length,1);
 const {items:evening}=await request(route+'/options?kind=evening',200,hr);
 await request(route+'/options?kind=off_peak',400,hr);
 const w=windows[0],stops=w.versions[0].stops;
 const directory=await request(route+'?serviceDate='+today,200,hr);
 assert.equal(directory.total,2);assert.equal(directory.summary.missing,2);
 const baseInput={membershipId:member,serviceWindowId:w.serviceWindowId,pickupStopId:stops[0].stopId,dropoffStopId:stops[1].stopId,startsOn:today,lastServiceDay:null};
 await request(route,409,hr,'POST',{...baseInput,pickupStopId:stops[1].stopId,dropoffStopId:stops[0].stopId});
 const morning=await request(route,201,hr,'POST',baseInput);
 assert.equal(morning.kind,'morning');
 assert.equal((await request(route,201,hr,'POST',baseInput)).assignmentId,morning.assignmentId);
 await request(route,409,hr,'POST',{...baseInput,dropoffStopId:stops[2].stopId});
 const ev=evening[0],evStops=ev.versions[0].stops;
 const pm=await request(route,201,hr,'POST',{...baseInput,serviceWindowId:ev.serviceWindowId,pickupStopId:evStops[0].stopId,dropoffStopId:evStops[2].stopId});
 assert.equal(pm.kind,'evening');
 assert.equal((await request('/rider/ferry-assignments',200,rider)).items.length,2);
 const compatible=await request(route+'/compatible-departures?'+new URLSearchParams({serviceWindowId:w.serviceWindowId,pickupStopId:stops[0].stopId,dropoffStopId:stops[1].stopId,serviceDate:today}),200,hr);
 assert.equal(compatible.items.length,1);assert.equal(compatible.items[0].ferrySeatLimit,2);
 assert.equal(compatible.planned.length,0);
 const planned=await request(route+'/compatible-departures?'+new URLSearchParams({serviceWindowId:w.serviceWindowId,pickupStopId:stops[0].stopId,dropoffStopId:stops[1].stopId,serviceDate:tomorrow}),200,hr);
 assert.equal(planned.planned.length,1);
 await request('/companies/'+foreign+'/assignments/'+morning.assignmentId,404,other);
 assert.equal((await request(route+'/'+morning.assignmentId+'/change-preview?effectiveOn='+tomorrow,200,hr)).hasHistoricalUse,false);
 const replacement=await request(route+'/'+morning.assignmentId+'/replace',201,hr,'POST',{
  serviceWindowId:w.serviceWindowId,pickupStopId:stops[0].stopId,dropoffStopId:stops[2].stopId,effectiveOn:tomorrow,lastServiceDay:null,reason:'Changed location'});
 assert.notEqual(replacement.assignmentId,morning.assignmentId);
 assert.equal((await request(route+'/'+morning.assignmentId,200,hr)).lastServiceDay,today);
 assert.ok((await request(route+'/'+morning.assignmentId+'/history',200,hr)).some(event=>event.eventType==='replaced'));
 const ended=await request(route+'/'+pm.assignmentId+'/end',200,hr,'POST',{firstIneligibleDate:today,reason:'No evening service'});
 assert.equal(ended.assignmentStatus,'cancelled');
 const future=await request(route+'?serviceDate='+tomorrow+'&search=Assignment%20API',200,hr);assert.equal(future.items[0].morning.assignmentId,replacement.assignmentId);
 const own=await request('/rider/ferry-assignments',200,rider);assert.equal(own.items.length,2);
 const spec=await request('/openapi.json',200);
 assert.ok(spec.paths['/companies/{companyId}/assignments/{assignmentId}/replace'].post);
});
