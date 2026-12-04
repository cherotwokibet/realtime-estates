// Builds a new disposable local Android JS export; no signing, installation or provider requests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig } from '@expo/config';
import { deploymentManifest } from '../packages/domain/tests/deployment-brand-fixture.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)),
  project = resolve(root, 'apps/mobile');
const owned = await realpath(await mkdtemp(join(tmpdir(), 'realtor-third-mobile-export-')));
assert.equal(dirname(owned), await realpath(tmpdir()));
assert.ok(basename(owned).startsWith('realtor-third-mobile-export-'));
const m = deploymentManifest(),
  env = { ...process.env };
for (const key of Object.keys(env)) if (/^(TENANT_|MOBILE_)/.test(key)) delete env[key];
Object.assign(env, {
  CI: '1',
  NODE_ENV: 'development',
  TENANT_SLUG: m.slug,
  TENANT_MANIFEST_JSON: JSON.stringify(m),
  MOBILE_APP_ICON: './assets/icons/sample-homes.png',
  MOBILE_APP_FOREGROUND_ICON: './assets/icons/sample-homes-foreground.png',
  MOBILE_CATALOGUE_MODE: 'synthetic-reference-public-v1',
  MOBILE_API_ORIGIN: 'https://third-api.example.invalid',
});
// getConfig uses process.env; retain and restore only this script's public configuration keys.
const keys = [
  ...new Set([
    ...Object.keys(process.env).filter((k) => /^(TENANT_|MOBILE_)/.test(k)),
    ...Object.keys(env).filter((k) => /^(TENANT_|MOBILE_)/.test(k)),
    'NODE_ENV',
  ]),
];
const old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
try {
  for (const key of keys) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  const config = getConfig(project, { skipSDKVersionRequirement: true }).exp;
  assert.equal(config.extra.companyBrand.tenantId, m.brand.tenantId);
  assert.equal(config.extra.mobileReference.apiOrigin, 'https://third-api.example.invalid');
  assert.equal(config.android.package, 'com.boniface.realtor.preview.third.synthetic.company');
} finally {
  for (const key of keys) {
    if (old[key] === undefined) delete process.env[key];
    else process.env[key] = old[key];
  }
}
const output = resolve(owned, 'android');
const child = spawn(
  process.execPath,
  [
    resolve(root, 'node_modules/expo/bin/cli'),
    'export',
    '--platform',
    'android',
    '--dev',
    '--max-workers',
    '2',
    '--output-dir',
    output,
  ],
  {
    cwd: project,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 180000,
  },
);
let log = '';
for (const stream of [child.stdout, child.stderr])
  stream.on('data', (b) => {
    log = (log + b).slice(-12000);
    process.stdout.write(b);
  });
const result = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('close', (code, signal) => resolve({ code, signal }));
});
assert.equal(result.code, 0, result.signal ?? log);
const metadata = JSON.parse(await readFile(resolve(output, 'metadata.json'), 'utf8'));
assert.ok(metadata.fileMetadata.android.bundle);
console.log(
  JSON.stringify({
    policy: 'owned-third-company-android-export-v1',
    outputDirectory: output,
    companySlug: m.slug,
    companyUuid: m.brand.tenantId,
    developmentBundle: true,
    launcherArtwork: 'existing explicitly selected synthetic test fixture',
    signedApkBuilt: false,
    physicalDeviceVerified: false,
    providerEnrollmentPerformed: false,
  }),
);
