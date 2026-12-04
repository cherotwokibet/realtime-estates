import { validateTenantBrandConfig } from './branding.js';
import { supportFields } from './platform-support.js';

/** Shared deployment presentation binding; never accepts caller identity or grants company access.
 * Optional companyContent is interpreted separately by its public-web contract, not by staff UI.
 */
export function validateDeploymentBrandCore(input: unknown, configuredSlug: string) {
  if (
    typeof configuredSlug !== 'string' ||
    configuredSlug.length > 63 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(configuredSlug)
  )
    throw Error('Canonical configured company required.');
  const root = supportFields(input, [
    'policy',
    'slug',
    'brand',
    'features',
    ...(input && typeof input === 'object' && Object.hasOwn(input, 'companyContent')
      ? ['companyContent']
      : []),
  ]);
  if (root.policy !== 'realtor-tenant-manifest-v1' || root.slug !== configuredSlug)
    throw Error('Deployment company mismatch.');
  const brand = validateTenantBrandConfig(root.brand),
    features = supportFields(root.features, ['advisorProfiles', 'contactActions']);
  if (
    brand.slug !== configuredSlug ||
    typeof features.advisorProfiles !== 'boolean' ||
    typeof features.contactActions !== 'boolean'
  )
    throw Error('Invalid deployment brand.');
  return Object.freeze({
    brand,
    features: Object.freeze({
      advisorProfiles: features.advisorProfiles,
      contactActions: features.contactActions,
    }),
  });
}
