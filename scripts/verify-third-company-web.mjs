// Owned compiled Next + local anonymous synthetic HTTP fixture only. No personal browser/provider.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reserveLoopbackPort } from './loopback-port.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const slug = 'third-synthetic-company',
  tenant = '00000000-0000-4000-8000-000000051201';
const brand = {
  tenantId: tenant,
  slug,
  companyName: 'Third Synthetic Manifest 512',
  colors: { primary: '#16425b', secondary: '#246246', accent: '#9e6b12', background: '#ffffff' },
  logo: { url: '/brands/third/logo.svg', alt: 'Synthetic third company' },
  contact: { email: 'third@example.invalid', phone: '0700000000' },
  locale: 'en-KE',
  currency: 'KES',
  features: { viewings: false, customerAccounts: false },
};
const approved = {
  companyName: 'Third Approved Synthetic 512',
  summary: 'Synthetic third-company summary.',
  about: 'Owned synthetic company integration only.',
  officeAddress: null,
  openingHours: null,
  colors: brand.colors,
};
let requests = 0,
  child,
  reserved,
  log = '';
const api = createServer((req, res) => {
  try {
    for (const name of ['authorization', 'cookie', 'x-tenant-id', 'x-actor-id'])
      assert.equal(req.headers[name], undefined);
    assert.equal(req.method, 'GET');
    const url = new URL(req.url, 'http://127.0.0.1');
    assert.ok(['/v2/properties', '/v2/public/company-settings'].includes(url.pathname));
    requests++;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        url.pathname === '/v2/properties'
          ? { items: [], limit: 100 }
          : { policy: 'public-company-settings-v1', tenantId: tenant, content: approved },
      ),
    );
  } catch (error) {
    log += String(error);
    res.writeHead(500);
    res.end('Synthetic fixture refused');
  }
});
try {
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  const apiOrigin = 'http://127.0.0.1:' + api.address().port;
  reserved = await reserveLoopbackPort();
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (/^(FIREBASE_|BROWSER_|HOSTED_|STAFF_|SUPPORT_|CUSTOMER_|WEB_|TENANT_)/.test(key))
      delete env[key];
  Object.assign(env, {
    NODE_ENV: 'development',
    TENANT_SLUG: slug,
    TENANT_MANIFEST_JSON: JSON.stringify({
      policy: 'realtor-tenant-manifest-v1',
      slug,
      brand,
      features: { advisorProfiles: true, contactActions: true },
    }),
    WEB_CATALOGUE_MODE: 'connected',
    WEB_CATALOGUE_DATA: 'synthetic',
    API_ORIGIN: apiOrigin,
    ALLOW_LOOPBACK_API: 'true',
    WEB_COMPANY_SETTINGS_MODE: 'synthetic-v1',
    WEB_COMPANY_SETTINGS_ORIGIN: apiOrigin,
    WEB_INDEXING: 'disabled',
  });
  const origin = 'http://127.0.0.1:' + reserved.port;
  await reserved.release();
  child = spawn(
    process.execPath,
    [
      resolve(root, 'node_modules/next/dist/bin/next'),
      'start',
      '-p',
      String(reserved.port),
      '-H',
      '127.0.0.1',
    ],
    { cwd: resolve(root, 'apps/web'), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout.on('data', (b) => (log = (log + b).slice(-8000)));
  child.stderr.on('data', (b) => (log = (log + b).slice(-8000)));
  const deadline = Date.now() + 40000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw Error(log);
    try {
      const response = await fetch(origin);
      ready = response.ok;
      await response.body?.cancel();
      if (ready) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(ready, log);
  for (const path of ['/', '/company', '/contact']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path + log);
    const html = await response.text();
    assert.ok(html.includes(approved.companyName), path);
    for (const foreign of [
      'Room to settle in',
      'Sample property advisor',
      'Sample Homes — test company',
    ])
      assert.equal(html.includes(foreign), false, path + foreign);
    assert.match(html, /noindex/);
  }
  assert.ok(requests > 0);
  console.log(
    JSON.stringify({
      policy: 'owned-third-company-next-http-v1',
      routes: 3,
      configuredCompany: slug,
      publicUuidMatched: true,
      anonymousFixtureRequests: requests,
      noDemoStock: true,
      providerRequestsMade: false,
      physicalDeviceVerified: false,
    }),
  );
} finally {
  if (child && child.exitCode === null) {
    child.kill();
    await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 3000))]);
  }
  if (reserved) await reserved.release();
  api.closeAllConnections();
  if (api.listening) await new Promise((resolve) => api.close(resolve));
}
