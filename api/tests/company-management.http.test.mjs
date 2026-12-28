import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
const base=process.env.EV_FERRY_TEST_API_URL;
if(!base)throw new Error('Set EV_FERRY_TEST_API_URL to the isolated API test instance');
const fixture='22000000-0000-4000-8000-000000000011';
async function request(path,status,token,method='GET',body){
  const response=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const data=response.status===204?null:await response.json();
  assert.equal(response.status,status,`${method} ${path}: ${JSON.stringify(data)}`);
  return data;
}
async function signIn(phone){
  const {otp}=await request('/auth/sign-in',200,null,'POST',{phone});
  return (await request('/auth/verify-otp',200,null,'POST',{phone,otp})).accessToken;
}
test('Root manages companies; HR and dispatch cannot change companies',async()=>{
  await request('/companies',401);
  const root=await signIn('+12025550121');
  const hr=await signIn('+12025550122');
  const dispatcher=await signIn('+12025550123');
  await request('/companies',403,hr);
  await request('/companies',403,dispatcher);
  await request('/companies',403,hr,'POST',{code:'FORBIDDEN',name:'Forbidden'});
  const directory=await request('/auth/companies',200,hr);
  assert.deepEqual(directory.companies.map(company=>company.id),[fixture]);
  const detail=await request('/companies/'+fixture,200,root);
  assert.equal(detail.activeHrCount,1);
  assert.equal(detail.pendingRegistrationCount,1);
  assert.equal(detail.currentBillingAgreement.monthlyFeeMmk,'500000');
  const blocked=await request('/companies/'+fixture,409,root,'DELETE');
  assert.equal(blocked.blockers.currentOrFutureMemberships,1);
  const code='HTTP-'+randomUUID().slice(0,8);
  await request('/companies',400,root,'POST',{code:' ',name:'Bad'});
  const company=await request('/companies',201,root,'POST',{code:' '+code+' ',name:' Test HTTP company '});
  assert.equal(company.code,code);
  assert.equal(company.name,'Test HTTP company');
  await request('/companies',409,root,'POST',{code:code.toLowerCase(),name:'Duplicate'});
  const list=await request('/companies?search='+code+'&pageSize=1',200,root);
  assert.equal(list.total,1);
  assert.equal(list.items[0].id,company.id);
  const changed=await request('/companies/'+company.id,200,root,'PATCH',{name:'Renamed HTTP company'});
  assert.equal(changed.name,'Renamed HTTP company');
  await request('/companies/'+company.id,204,root,'DELETE');
  await request('/companies/'+company.id,204,root,'DELETE');
  await request('/companies/'+company.id,409,root,'PATCH',{name:'Cannot edit'});
  assert.equal((await request('/companies?search='+code+'&status=retired',200,root)).items[0].status,'retired');
  assert.ok(!(await request('/auth/companies',200,root)).companies.some(item=>item.id===company.id));
});
