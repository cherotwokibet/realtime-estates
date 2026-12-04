// Owned compiled Next HTTP check. No personal browser, identity provider or protected API fixture.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deploymentManifest } from '../packages/domain/tests/deployment-brand-fixture.mjs';
import { reserveLoopbackPort } from './loopback-port.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
let routes = 0;
for (const hosted of [false, true]) {
  let child,
    reserved,
    log = '';
  try {
    const env = { ...process.env },
      manifest = deploymentManifest();
    for (const key of Object.keys(env))
      if (
        /^(FIREBASE_|BROWSER_|HOSTED_|STAFF_|SUPPORT_|CUSTOMER_|WEB_|TENANT_|API_|NEXT_PUBLIC_)/.test(
          key,
        )
      )
        delete env[key];
    Object.assign(env, {
      NODE_ENV: 'production',
      TENANT_SLUG: manifest.slug,
      TENANT_MANIFEST_JSON: JSON.stringify(manifest),
    });
    if (hosted) env.HOSTED_STAFF_API_ORIGIN = 'https://synthetic-api.example.invalid';
    reserved = await reserveLoopbackPort();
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
      {
        cwd: resolve(root, 'apps/admin'),
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    child.stdout.on('data', (b) => (log = (log + b).slice(-8000)));
    child.stderr.on('data', (b) => (log = (log + b).slice(-8000)));
    let ready = false;
    const deadline = Date.now() + 40000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw Error(log);
      try {
        const r = await fetch(origin);
        ready = r.ok;
        await r.body?.cancel();
        if (ready) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.ok(ready, log);
    for (const path of ['/', '/sign-in', '/listings']) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200, path + log);
      const html = await response.text();
      assert.ok(html.includes('--color-primary:#16425b'), path);
      assert.match(html, /noindex/);
      for (const foreign of [
        'Room to settle in',
        'Realtime Estates Ltd',
        'Sample Homes — test company',
      ])
        assert.equal(html.includes(foreign), false, path + foreign);
      if (path === '/') assert.match(html, /Staff administration is unavailable here/);
      if (path === '/listings') assert.ok(html.includes(manifest.brand.companyName));
      routes++;
    }
  } finally {
    if (child && child.exitCode === null) {
      child.kill();
      await Promise.race([
        once(child, 'exit'),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    }
    await reserved?.release();
  }
}
console.log(
  JSON.stringify({
    policy: 'owned-third-company-admin-http-v1',
    routes,
    hostedAndUnconfiguredBoundaries: true,
    noDemoStock: true,
    realIdentityProviderVerified: false,
    physicalDeviceVerified: false,
  }),
);
