import assert from 'node:assert/strict';
import test from 'node:test';
const base=process.env.EV_FERRY_TEST_API_URL;
if(!base)throw new Error('Set isolated API URL');
const companyA='34000000-0000-4000-8000-000000000001',companyB='34000000-0000-4000-8000-000000000002';
const roster=company=>'/companies/'+company+'/roster';
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yangon',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function request(path,status,token,method='GET',body){
 const response=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const data=await response.json();
 assert.equal(response.status,status,method+' '+path+': '+JSON.stringify(data));return data;
}
async function signIn(phone){
 const {otp}=await request('/auth/sign-in',200,null,'POST',{phone});
 return (await request('/auth/verify-otp',200,null,'POST',{phone,otp})).accessToken;
}
const row=(rowNumber,employeeName,phone)=>({rowNumber,employeeName,phone,startsOn:today,lastServiceDay:null});
test('batch registration uses the same company scope, restriction, conflict and idempotency checks',async()=>{
 const hr=await signIn('+12025550622'),other=await signIn('+12025550623'),support=await signIn('+12025550624'),rider=await signIn('+12025550626');
 const {id:riderId}=await request('/rider/me',200,rider);
 await request('/customer-service/riders/'+riderId+'/restrictions',201,support,'POST',{reason:'Batch restriction',expiresAt:null});
 const batch=roster(companyA)+'/batch';
 await request(batch,401,null,'POST',{rows:[row(2,'Unauthorized','+12025550740')]});
 await request(batch,403,other,'POST',{rows:[row(2,'Unauthorized','+12025550740')]});
 const {rowNumber,...overlap}=row(2,'Foreign employee','+12025550741');
 await request(roster(companyB),201,other,'POST',overlap);
 const records=[row(2,'Batch valid','+12025550740'),row(3,'Batch invalid','abc'),row(4,'Batch conflict','+12025550741'),row(5,'Batch restricted','+12025550626')];
 const result=await request(batch,200,hr,'POST',{rows:records});
 assert.equal(result.registered,1);assert.equal(result.failed,3);
 assert.deepEqual(result.items.map(x=>x.status),['registered','failed','failed','failed']);
 assert.equal(result.items[2].code,'enrollment_conflict');assert.equal(result.items[3].code,'rider_restricted');
 const replay=await request(batch,200,hr,'POST',{rows:[records[0]]});
 assert.equal(replay.items[0].membershipId,result.items[0].membershipId);
 const listed=await request(roster(companyA)+'?search=Batch%20valid',200,hr);
 assert.equal(listed.total,1);
 await request(batch,400,hr,'POST',{rows:[]});
 await request(batch,400,hr,'POST',{rows:[records[0],records[0]]});
 assert.equal((await request(roster(companyA)+'?search=Batch%20invalid',200,hr)).total,0);
});
