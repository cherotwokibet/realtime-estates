import { resolveDemoTenantSlug, type DemoTenantSlug } from '@realtor/demo';
import { resolveTenantManifest } from './tenant-manifest.ts';
/** Trusted server deployment settings only. Never call with request headers, URL parameters or form fields. */
export function resolveDeploymentCompany(
  env: Readonly<{ TENANT_SLUG?: string; TENANT_MANIFEST_JSON?: string }>,
) {
  const slug = env.TENANT_SLUG ?? 'realtime-estates';
  if (typeof slug !== 'string' || slug.length > 63 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
    throw Error('Canonical configured company required.');
  let demoSlug: DemoTenantSlug | null = null;
  try {
    demoSlug = resolveDemoTenantSlug(slug);
  } catch {}
  const manifest = resolveTenantManifest(env.TENANT_MANIFEST_JSON, slug);
  if (demoSlug === null && manifest.status !== 'configured')
    throw Error('New companies require a matching validated deployment manifest.');
  return Object.freeze({ slug, demoSlug, manifest });
}
