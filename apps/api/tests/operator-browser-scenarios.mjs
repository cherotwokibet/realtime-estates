import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
export const origin = 'https://synthetic-web.example';
export const projectId = 'realtor-synthetic-staging';
export const tenantId = '00000000-0000-4000-8000-000000000001';
export const operatorId = '00000000-0000-4000-8000-000000494080';
export const actorId = '00000000-0000-4000-8000-000000494010';
export const config = {
  mode: 'synthetic-operator-browser-v1',
  projectId,
  applicationOrigin: origin,
};
export const request = (path, method = 'GET', cookie = '', body, extra = {}) =>
  new Request(origin + path, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(method === 'POST' ? { origin } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...extra,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
export async function begin(bridge, base = '/operator/auth/') {
  const r = await bridge.handle(request(base + 'login', 'POST'));
  assert.equal(r.status, 200);
  const value = await r.json();
  assert.equal(
    value.policy,
    base === '/auth/' ? 'firebase-browser-login-v1' : 'firebase-operator-browser-login-v1',
  );
  return { state: value.state, cookie: r.headers.getSetCookie()[0].split(';')[0] };
}
export async function signIn(
  bridge,
  base = '/operator/auth/',
  token = 'operator507.payload.signature',
) {
  const start = await begin(bridge, base);
  const r = await bridge.handle(
    request(base + 'firebase', 'POST', start.cookie, { state: start.state, idToken: token }),
  );
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { signedIn: true });
  assert.ok(
    r.headers
      .getSetCookie()
      .every((x) => !x.includes(token) && x.includes('HttpOnly') && x.includes('Secure')),
  );
  return r.headers
    .getSetCookie()
    .find((x) => x.includes('_session_'))
    .split(';')[0];
}
export async function verifyIsolation(operator, company, mutate) {
  const companyCookie = await signIn(company, '/auth/', 'company507.payload.signature');
  const hash = createHash('sha256')
    .update('firebase|' + projectId + '||' + origin + '|' + tenantId)
    .digest('hex')
    .slice(0, 12);
  assert.ok(companyCookie.startsWith('__Host-realtor_firebase_session_' + hash + '='));
  const operatorCookie = await signIn(operator);
  assert.ok(operatorCookie.startsWith('__Host-realtor_firebase_operator_session_'));
  const combined = companyCookie + '; ' + operatorCookie;
  const session = await (
    await operator.handle(request('/operator/auth/session', 'GET', combined))
  ).json();
  assert.deepEqual(Object.keys(session.account).sort(), ['expiresAt', 'operatorId']);
  assert.equal(session.account.operatorId, operatorId);
  assert.ok(session.csrf);
  assert.ok(!JSON.stringify(session).includes('payload.signature'));
  const auth = await operator.authenticateSession(request('/operator/work', 'GET', combined));
  assert.equal(auth.operatorId, operatorId);
  assert.equal('actorId' in auth, false);
  assert.equal('tenantId' in auth, false);
  const companyAuth = await company.authenticateSession(request('/company/work', 'GET', combined));
  assert.equal(companyAuth.actorId, actorId);
  assert.equal(companyAuth.tenantId, tenantId);
  assert.deepEqual(
    await (await operator.handle(request('/operator/auth/session', 'GET', companyCookie))).json(),
    { account: null, csrf: null },
  );
  assert.deepEqual(
    await (await company.handle(request('/auth/session', 'GET', operatorCookie))).json(),
    { account: null, csrf: null },
  );
  assert.equal((await operator.handle(request('/auth/session', 'GET', combined))).status, 404);
  assert.equal(
    (await company.handle(request('/operator/auth/session', 'GET', combined))).status,
    404,
  );
  assert.equal(
    (
      await operator.handle(
        request('/operator/auth/session', 'GET', operatorCookie + '; ' + operatorCookie),
      )
    ).status,
    401,
  );
  for (const headers of [
    { 'x-platform-role': 'admin' },
    { 'x-company-id': tenantId },
    { origin: 'https://foreign.example' },
  ])
    assert.equal(
      (
        await operator.handle(
          request('/operator/auth/session', 'GET', combined, undefined, headers),
        )
      ).status,
      401,
    );
  assert.equal(
    (await operator.handle(request('/operator/auth/logout', 'POST', combined))).status,
    401,
  );
  await mutate(false);
  assert.equal(
    (await operator.handle(request('/operator/auth/session', 'GET', combined))).status,
    401,
  );
  assert.equal((await company.handle(request('/auth/session', 'GET', combined))).status, 200);
  await mutate(true);
  assert.equal(
    (
      await operator.handle(
        request('/operator/auth/logout', 'POST', combined, undefined, {
          'x-csrf-token': session.csrf,
        }),
      )
    ).status,
    200,
  );
  assert.deepEqual(
    await (await operator.handle(request('/operator/auth/session', 'GET', operatorCookie))).json(),
    { account: null, csrf: null },
  );
  assert.equal((await company.handle(request('/auth/session', 'GET', companyCookie))).status, 200);
  return { companyCookie, operatorCookie };
}
