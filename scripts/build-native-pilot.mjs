/** Owned CI debug candidate only; no EAS, production signing, device or provider claim. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { previewApplicationId } from '@realtor/domain';

assert(process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true');
assert.equal(process.env.GITHUB_REPOSITORY, 'cherotwokibet/realtime-estates');
assert.equal(process.env.REALTOR_ANDROID_PILOT_BUILD_POLICY, 'owned-debug-build-v1');
const customerMode = process.env.REALTOR_ANDROID_CUSTOMER_PILOT_MODE;
assert([undefined, '', 'synthetic-mobile-customer-v1'].includes(customerMode));
const tenant = process.env.TENANT_SLUG;
assert(['realtime-estates', 'sample-homes'].includes(tenant));
const root = dirname(dirname(fileURLToPath(import.meta.url)));
assert.equal(await realpath(root), await realpath(process.env.GITHUB_WORKSPACE));
const mobile = join(root, 'apps/mobile'),
  native = join(mobile, 'android');
assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }), '');
assert.equal(
  execFileSync('git', ['ls-files', 'apps/mobile/android'], { cwd: root, encoding: 'utf8' }),
  '',
);
await assert.rejects(stat(native), { code: 'ENOENT' });
const out = join(await realpath(process.env.RUNNER_TEMP), 'realtor-native-debug-candidate');
await mkdir(out, { mode: 0o700 });
const env = Object.fromEntries(
  [
    'PATH',
    'HOME',
    'ANDROID_HOME',
    'ANDROID_SDK_ROOT',
    'JAVA_HOME',
    'GRADLE_USER_HOME',
    'LANG',
    'LC_ALL',
    'TMPDIR',
    'TMP',
    'TEMP',
  ]
    .filter((k) => process.env[k] !== undefined)
    .map((k) => [k, process.env[k]]),
);
Object.assign(env, {
  CI: '1',
  NODE_ENV: 'development',
  EXPO_NO_TELEMETRY: '1',
  TENANT_SLUG: tenant,
  MOBILE_CATALOGUE_MODE: 'synthetic-public-pilot-v1',
  MOBILE_API_ORIGIN: 'http://127.0.0.1:4101',
  MOBILE_ALLOW_LOOPBACK_API: 'true',
  MOBILE_PILOT_BUILD_VARIANT: 'owned-debug-v1',
  NODE_OPTIONS: '--max-old-space-size=1536 --dns-result-order=ipv4first',
});
if (customerMode) env.MOBILE_PILOT_CUSTOMER_MODE = customerMode;
const expectedPackage = previewApplicationId(tenant) + '.connected';
const receipt = {
  sourceCommit: process.env.GITHUB_SHA,
  tenantSlug: tenant,
  packageId: expectedPackage,
  status: 'started',
  profile: 'owned-debug-v1',
  syntheticCustomerMode: customerMode || null,
  requiresMetro: true,
  embeddedApplicationBundleVerified: false,
  deviceInstalled: false,
  deviceUiVerified: false,
  physicalDeviceVerified: false,
  managedProviderVerified: false,
  productionSigning: false,
  billingChanged: false,
  oldPreviewModified: false,
};
const save = () =>
  writeFile(join(out, 'build-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
await save();
function run(command, args, cwd = mobile, capture = false, timeout = 120000) {
  return execFileSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    maxBuffer: 2 * 1024 * 1024,
    timeout,
  });
}
try {
  const cli = join(root, 'node_modules/expo/bin/cli');
  const config = JSON.parse(
    run('node', [cli, 'config', '--type', 'public', '--json'], mobile, true),
  );
  assert.equal(config.android.package, expectedPackage);
  assert.equal(config.ios.bundleIdentifier, expectedPackage);
  assert(config.name.endsWith(' Connected Preview'));
  assert.equal(config.extra.mobilePilot.mode, 'synthetic-public-pilot-v1');
  assert.equal(config.extra.mobilePilot.apiOrigin, 'http://127.0.0.1:4101');
  assert.equal(config.extra.mobilePilot.customerMode, customerMode || undefined);
  assert.equal(config.extra.nativeFirebase, undefined);
  assert.equal(config.extra.mobileReference, undefined);
  await writeFile(join(out, 'expo-public-config.json'), JSON.stringify(config, null, 2) + '\n');
  const before = JSON.parse(await readFile(join(mobile, 'package.json'), 'utf8'));
  run('node', [cli, 'prebuild', '--platform', 'android', '--no-install']);
  const after = JSON.parse(await readFile(join(mobile, 'package.json'), 'utf8'));
  assert.deepEqual(
    { ...after, scripts: before.scripts },
    before,
    'Prebuild must not change dependency/configuration inputs.',
  );
  await writeFile(
    join(out, 'prebuild-script-changes.json'),
    JSON.stringify({ before: before.scripts, after: after.scripts }, null, 2) + '\n',
  );
  receipt.status = 'native-project-generated';
  await save();
  run(
    './gradlew',
    [
      ':app:assembleDebug',
      '--no-daemon',
      '--info',
      '--stacktrace',
      '--max-workers=2',
      '-PreactNativeArchitectures=arm64-v8a,x86_64',
      '-Dorg.gradle.jvmargs=-Xmx3072m -XX:MaxMetaspaceSize=768m',
    ],
    native,
    false,
    1200000,
  );
  const apk = join(native, 'app/build/outputs/apk/debug/app-debug.apk');
  const tools = (await readdir(join(env.ANDROID_HOME, 'build-tools')))
    .filter((s) => /^\d+\.\d+\.\d+$/.test(s))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .at(-1);
  assert(tools);
  const toolRoot = join(env.ANDROID_HOME, 'build-tools', tools);
  const badging = run(join(toolRoot, 'aapt'), ['dump', 'badging', apk], native, true);
  assert(badging.includes("package: name='" + expectedPackage + "'"));
  assert(badging.includes('application-debuggable'));
  assert(badging.includes("'arm64-v8a'") && badging.includes("'x86_64'"));
  const signature = run(
    join(toolRoot, 'apksigner'),
    ['verify', '--verbose', '--print-certs', apk],
    native,
    true,
  );
  assert(signature.includes('Android Debug'));
  await writeFile(join(out, 'apk-badging.txt'), badging);
  await writeFile(join(out, 'apk-signature.txt'), signature);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(apk)) hash.update(chunk);
  const target = join(out, `realtor-connected-debug-${tenant}.apk`);
  await copyFile(apk, target, constants.COPYFILE_EXCL);
  Object.assign(receipt, {
    status: 'build-and-package-inspection-passed',
    apk: target,
    apkSha256: hash.digest('hex'),
    apkBytes: (await stat(target)).size,
    abis: ['arm64-v8a', 'x86_64'],
    debugSigningVerified: true,
    appName: config.name,
  });
  await save();
  console.log(JSON.stringify(receipt));
} catch (error) {
  receipt.status = 'failed';
  receipt.failure = error instanceof Error ? error.message : 'Build failed.';
  await save();
  throw error;
}
