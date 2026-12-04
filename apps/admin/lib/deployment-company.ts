import {
  brandThemeCss,
  parseCompanySettingsJson,
  validateDeploymentBrandCore,
  PLATFORM_SUPPORT_UUID,
} from '@realtor/domain';
import {
  getDemoBrand,
  getDemoThemeCss,
  resolveDemoTenantSlug,
  type DemoTenantSlug,
} from '@realtor/demo';
type Env = Readonly<Record<string, string | undefined>>;
/** Server deployment settings only. A brand is presentation, never a staff authority context. */
export function adminDeploymentCompany(env: Env = process.env) {
  const slug = env.TENANT_SLUG ?? 'realtime-estates';
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 63)
    throw Error('Canonical configured company required.');
  let demoSlug: DemoTenantSlug | null = null;
  try {
    demoSlug = resolveDemoTenantSlug(slug);
  } catch {}
  if (env.TENANT_MANIFEST_JSON === undefined) {
    if (demoSlug === null) throw Error('New companies require a validated deployment manifest.');
    return Object.freeze({
      slug,
      demoSlug,
      tenantId: null,
      brand: getDemoBrand(demoSlug),
      themeCss: getDemoThemeCss(demoSlug),
    });
  }
  const source = env.TENANT_MANIFEST_JSON;
  if (new TextEncoder().encode(source).length > 65536)
    throw Error('Deployment manifest too large.');
  const { brand } = validateDeploymentBrandCore(parseCompanySettingsJson(source), slug);
  if (!PLATFORM_SUPPORT_UUID.test(brand.tenantId)) throw Error('Configured company UUID required.');
  const initials = brand.companyName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase();
  return Object.freeze({
    slug,
    demoSlug,
    tenantId: brand.tenantId,
    brand: Object.freeze({
      name: brand.companyName,
      primary: brand.colors.primary,
      accent: brand.colors.accent,
      initials,
    }),
    themeCss: brandThemeCss(brand.colors),
  });
}
export const getAdminBrand = (env: Env = process.env) => adminDeploymentCompany(env).brand;
export function assertHostedCompanyBinding(env: Env, tenantId: string) {
  const company = adminDeploymentCompany(env);
  if (company.tenantId !== null && company.tenantId !== tenantId)
    throw Error('Hosted company does not match deployment.');
  return company;
}
