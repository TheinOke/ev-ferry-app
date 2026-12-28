import assert from 'node:assert/strict';
import test from 'node:test';

const base = process.env.EV_FERRY_TEST_API_URL;
if (!base) throw new Error('Set the isolated API URL');

async function request(path, status, token, method = 'GET', body) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(data));
  return data;
}

async function signIn(phone) {
  const { otp } = await request('/auth/sign-in', 200, null, 'POST', { phone });
  return (await request('/auth/verify-otp', 200, null, 'POST', { phone, otp })).accessToken;
}

test('Rider Support grant, sign-in, authorization, role filters and session revocation', async () => {
  const admin = await signIn('+12025550141');
  const dispatcher = await signIn('+12025550142');
  const hr = await signIn('+12025550143');
  await request('/auth/customer-service-access', 401);
  await request('/auth/customer-service-access', 200, admin);
  await request('/auth/customer-service-access', 403, dispatcher);
  await request('/auth/customer-service-access', 403, hr);
  const { items: roles } = await request('/roles', 200, admin);
  assert.ok(roles.some(role => role.role === 'rider_support' && role.assignable));
  const phone = '+12025550144';
  const payload = { fullName: 'API Rider Support', phone, staffRoles: ['rider_support'], companyIds: [] };
  const user = await request('/users', 201, admin, 'POST', payload);
  assert.deepEqual(user.staffRoles, ['rider_support']);
  assert.deepEqual(user.companyAccess, { all: false, companies: [] });
  assert.ok((await request('/users?role=rider_support', 200, admin)).items.some(item => item.id === user.id));
  const support = await signIn(phone);
  const access = await request('/auth/me', 200, support);
  assert.deepEqual(access.roles, ['rider_support']);
  assert.deepEqual(access.companyAccess, { all: false, companyIds: [] });
  assert.deepEqual(await request('/auth/customer-service-access', 200, support), { allowed: true });
  for (const path of ['/auth/dispatch-access', '/auth/companies', '/users', '/roles', '/audit-logs', '/lines', '/companies']) {
    await request(path, 403, support);
  }
  await request('/users/' + user.id + '/access', 403, support, 'PUT', { staffRoles: ['root_admin'], companyIds: [] });
  const updated = await request('/users/' + user.id + '/access', 200, admin, 'PUT', { staffRoles: ['dispatcher'], companyIds: [] });
  assert.deepEqual(updated.staffRoles, ['dispatcher']);
  await request('/auth/customer-service-access', 401, support);
  const next = await signIn(phone);
  await request('/auth/customer-service-access', 403, next);
  await request('/auth/dispatch-access', 200, next);
});
