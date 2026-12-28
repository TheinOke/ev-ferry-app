import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';

const base = process.env.EV_FERRY_TEST_API_URL;
const previewContainer = process.env.EV_FERRY_TEST_API_CONTAINER;
if (!base || !previewContainer) throw new Error('Set the isolated API URL and preview container');
async function request(path, status, token, method = 'GET', body) {
  const res = await fetch(base + path, { method, headers: {
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  assert.equal(res.status,status,method+' '+path+': '+JSON.stringify(data));
  return data;
}
async function signIn(phone) {
  const { otp } = await request('/auth/sign-in',200,null,'POST',{phone});
  return (await request('/auth/verify-otp',200,null,'POST',{phone,otp})).accessToken;
}
function previewOtp(challengeId) {
  const logs = execFileSync('docker',['logs',previewContainer],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
  const event = logs.split(/\r?\n/).filter(line=>line.includes('Rider OTP preview delivery')&&line.includes(challengeId)).at(-1);
  assert.ok(event,'OTP delivered to preview channel');
  return JSON.parse(event.slice(event.indexOf('{'))).otp;
}
test('rider scope, self and assisted OTP, phone change, restrictions, audit and mobile profile',async()=>{
  const support=await signIn('+12025550702');
  const dispatcher=await signIn('+12025550703');
  const hr=await signIn('+12025550704');
  const root=await signIn('+12025550701');
  const path='/customer-service/riders';
  await request(path,401);
  await request(path,403,dispatcher);
  await request(path,403,hr);
  const directory=await request(path+'?search=Hidden%20Company',200,support);
  assert.equal(directory.total,0);
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yangon',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  assert.ok((await request(path+'?registeredFrom='+today+'&registeredTo='+today,200,support)).total>0);
  await request(path+'?registeredFrom=2027-02-30',400,support);
  assert.equal((await request(path+'?registeredTo=2000-01-01',200,support)).total,0);
  const employee=await signIn('+12025550706');
  const {id:employeeId}=await request('/rider/me',200,employee);
  await request(path+'/'+employeeId,404,support);
  const registration=await request('/auth/rider-registration',201,null,'POST',{fullName:'HTTP Self Rider',phone:'+12025550707'});
  const verified=await request('/auth/rider-registration/'+registration.id+'/verify',200,null,'POST',{otp:registration.otp});
  assert.equal(verified.status,'registered');
  await request('/auth/rider-registration/'+registration.id+'/verify',401,null,'POST',{otp:registration.otp});
  const rider=await signIn('+12025550707');
  assert.equal((await request('/rider/me',200,rider)).id,verified.riderId);
  const target=path+'/'+verified.riderId;
  assert.equal((await request(target,200,support)).phoneVerified,true);
  assert.equal((await request(target,200,support,'PATCH',{fullName:'Updated Self Rider'})).fullName,'Updated Self Rider');
  const restricted=await request(target+'/restrictions',201,support,'POST',{reason:'Policy violation',expiresAt:null});
  assert.equal(restricted.bookingAccess,'restricted');
  assert.equal((await request('/rider/me',200,rider)).bookingAccess,'restricted');
  await request(target+'/restrictions',409,support,'POST',{reason:'Duplicate',expiresAt:null});
  const lifted=await request(target+'/restrictions/'+restricted.activeRestriction.id+'/lift',200,support,'POST',{reason:'Resolved'});
  assert.equal(lifted.bookingAccess,'allowed');
  assert.equal((await request(target+'/restrictions',200,support))[0].status,'lifted');
  const assisted=await request('/customer-service/registrations',201,support,'POST',{fullName:'HTTP Assisted Rider',phone:'+12025550708'});
  assert.equal(assisted.otp,undefined);
  assert.equal((await request('/customer-service/identity-challenges/'+assisted.id,200,support)).status,'pending');
  const confirmed=await request('/auth/rider-registration/'+assisted.id+'/verify',200,null,'POST',{otp:previewOtp(assisted.id)});
  assert.equal(confirmed.status,'registered');
  assert.ok((await request('/customer-service/registrations',200,support)).items.some(x=>x.id===assisted.id&&x.status==='completed'));
  const change=await request(target+'/phone-change',201,support,'POST',{newPhone:'+12025550709'});
  assert.equal(change.otp,undefined);
  assert.equal((await request('/auth/rider-phone-change/'+change.id+'/verify',200,null,'POST',{otp:previewOtp(change.id)})).riderId,verified.riderId);
  assert.equal((await request('/customer-service/identity-challenges/'+change.id,200,support)).status,'completed');
  await request('/rider/me',401,rider);
  const newRider=await signIn('+12025550709');
  assert.equal((await request('/rider/me',200,newRider)).id,verified.riderId);
  const audit=await request('/audit-logs?resource=rider_restrictions',200,root);
  assert.ok(audit.items.some(x=>x.operation==='INSERT'));
});
