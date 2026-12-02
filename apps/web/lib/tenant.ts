import { getDemoBrand, getDemoThemeCss } from '@realtor/demo';
import { resolveDeploymentCompany } from './deployment-company.ts';
// Server build/deployment context; posted tenant IDs never select protected data.
const deploymentCompany = resolveDeploymentCompany({
  TENANT_SLUG: process.env.TENANT_SLUG,
  TENANT_MANIFEST_JSON: process.env.TENANT_MANIFEST_JSON,
});
export const tenantSlug = deploymentCompany.slug;
export const tenantManifest = deploymentCompany.manifest;
if (tenantManifest.status === 'invalid')
  throw new Error('TENANT_MANIFEST_JSON must be a valid manifest for the configured tenant.');
export const tenantBrand =
  tenantManifest.status === 'configured'
    ? {
        name: tenantManifest.manifest.brand.companyName,
        primary: tenantManifest.manifest.brand.colors.primary,
        accent: tenantManifest.manifest.brand.colors.accent,
        initials: tenantManifest.manifest.brand.companyName
          .split(/\s+/)
          .slice(0, 2)
          .map((word) => word[0])
          .join('')
          .toUpperCase(),
      }
    : getDemoBrand(deploymentCompany.demoSlug!);
export const tenantThemeCss =
  tenantManifest.status === 'configured'
    ? tenantManifest.manifest.themeCss
    : getDemoThemeCss(deploymentCompany.demoSlug!);
