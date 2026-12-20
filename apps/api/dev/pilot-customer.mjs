/** Explicit disposable customer extension of the current staff SQL catalogue. */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
export const pilotCustomerMode = 'synthetic-mobile-customer-v1';
const customer = (persona) =>
  '00000000-0000-4000-8000-0000000000' + (persona === 'a' ? '13' : '15');
export async function initializePilotCustomers(db, tenantId) {
  await db.exec(
    await readFile(
      new URL('../../../database/proposals/customer-favourites.sql', import.meta.url),
      'utf8',
    ),
  );
  for (const persona of ['a', 'b'])
    await db.query(
      "INSERT INTO app_private.memberships(tenant_id,user_id,role) VALUES($1,$2,'customer') ON CONFLICT(tenant_id,user_id) DO NOTHING",
      [tenantId, customer(persona)],
    );
}
export async function pilotCustomerGrant(request, origin, tenantId, issueShortToken) {
  const url = new URL(request.url);
  if (url.pathname !== '/dev/mobile-customer/session') return null;
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  const refused = () =>
    Response.json({ error: 'Preview sign-in unavailable.' }, { status: 404, headers });
  const persona = request.headers.get('x-realtor-preview-customer');
  if (
    request.method !== 'POST' ||
    request.url !== origin + '/dev/mobile-customer/session' ||
    request.headers.has('origin') ||
    request.headers.has('sec-fetch-site') ||
    request.headers.has('authorization') ||
    request.headers.has('cookie') ||
    !['a', 'b'].includes(persona) ||
    request.headers.has('transfer-encoding') ||
    (request.headers.has('content-length') && request.headers.get('content-length') !== '0')
  )
    return refused();
  if ((await request.arrayBuffer()).byteLength !== 0) return refused();
  const customerId = customer(persona);
  const issued = await issueShortToken(customerId);
  return Response.json(
    {
      policy: 'runtime-customer-grant-v1',
      tenantId,
      customerId,
      generation: randomUUID(),
      ...issued,
    },
    { headers },
  );
}
