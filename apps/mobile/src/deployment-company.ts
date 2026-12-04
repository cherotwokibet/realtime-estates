import {
  validateTenantBrandConfig,
  createBrandTheme,
  PLATFORM_SUPPORT_UUID,
} from '@realtor/domain';
import {
  getDemoBrand,
  getDemoTheme,
  resolveDemoTenantSlug,
  type DemoTenantSlug,
} from '@realtor/demo';
/** Public build/runtime presentation. Never grants a device a company role or API override. */
export function resolveMobileCompany(tenant: unknown, configuredBrand?: unknown) {
  const slug = tenant === undefined ? 'realtime-estates' : tenant;
  if (typeof slug !== 'string' || slug.length > 63 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
    throw Error('Configured mobile company required.');
  let demoSlug: DemoTenantSlug | null = null;
  try {
    demoSlug = resolveDemoTenantSlug(slug);
  } catch {}
  if (configuredBrand === undefined) {
    if (demoSlug === null) throw Error('New mobile companies require a validated brand.');
    return Object.freeze({
      slug,
      demoSlug,
      tenantId: null,
      brandConfig: null,
      brand: getDemoBrand(demoSlug),
      theme: getDemoTheme(demoSlug),
    });
  }
  const brand = validateTenantBrandConfig(configuredBrand);
  if (brand.slug !== slug || !PLATFORM_SUPPORT_UUID.test(brand.tenantId))
    throw Error('Mobile company binding mismatch.');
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
    brandConfig: brand,
    brand: Object.freeze({
      name: brand.companyName,
      primary: brand.colors.primary,
      accent: brand.colors.accent,
      initials,
    }),
    theme: createBrandTheme(brand.colors),
  });
}
/** Explicit owner-selected existing public asset path; Expo performs actual asset processing later. */
export function mobileCompanyIcon(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 240 ||
    !/^\.\/assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.png$/.test(value)
  )
    throw Error('Explicit mobile PNG asset required.');
  return value;
}
