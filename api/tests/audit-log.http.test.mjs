import assert from 'node:assert/strict';
import test from 'node:test';
const base=process.env.EV_FERRY_TEST_API_URL;
if(!base)throw new Error('Set the isolated API URL');
async function request(path,status,token,method='GET',body){
  const response=await fetch(base+path,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const data=await response.json();
  assert.equal(response.status,status,`${method} ${path}: ${JSON.stringify(data)}`);
  return data;
}
async function signIn(phone){
  const {otp}=await request('/auth/sign-in',200,null,'POST',{phone});
  return (await request('/auth/verify-otp',200,null,'POST',{phone,otp})).accessToken;
}
test('Audit Log root-only list, filters, Yangon boundary, detail and input validation',async()=>{
  await request('/audit-logs',401);
  const root=await signIn('+12025550131');
  const dispatcher=await signIn('+12025550132');
  const hr=await signIn('+12025550133');
  await request('/audit-logs',403,dispatcher);
  await request('/audit-logs/resources',403,hr);
  await request('/audit-logs/23000000-0000-4000-8000-000000000021',403,hr);
  const day=await request('/audit-logs?from=2027-02-02&to=2027-02-02&pageSize=1',200,root);
  assert.equal(day.total,2);
  assert.equal(day.items[0].recordId,'audit-boundary-two');
  const page=await request('/audit-logs?from=2027-02-02&to=2027-02-02&pageSize=1&page=2',200,root);
  assert.equal(page.items[0].recordId,'audit-boundary-one');
  const filtered=await request('/audit-logs?resource=companies&operation=UPDATE&search=Audit%20test%20root',200,root);
  assert.equal(filtered.total,1);
  const detail=await request('/audit-logs/'+filtered.items[0].id,200,root);
  assert.equal(detail.actorName,'Audit test root');
  assert.equal(detail.recordId,'audit-boundary-one');
  assert.ok((await request('/audit-logs/resources',200,root)).resources.includes('companies'));
  await request('/audit-logs?from=2027-02-30',400,root);
  await request('/audit-logs?from=2027-02-03&to=2027-02-02',400,root);
  await request('/audit-logs?operation=OTHER',400,root);
  await request('/audit-logs?pageSize=101',400,root);
  await request('/audit-logs/bad',400,root);
  await request('/audit-logs/00000000-0000-4000-8000-000000000000',404,root);
});
