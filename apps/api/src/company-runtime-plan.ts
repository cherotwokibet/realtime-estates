import {
  validateCompanyOnboarding,
  validateOnboardingReceipt,
  validateDeploymentBrandCore,
  supportFields,
} from '@realtor/domain';
import { validateHostedApiConfig } from './hosted-api.js';
import { validateNativeCustomerGatewayConfig } from './native-customer-gateway.js';

/** Generates owner-reviewed configuration only: no credentials, environment mutation or deployment. */
export function createCompanyRuntimePlan(input: unknown) {
  if (process.env.NODE_ENV === 'production') throw Error('Synthetic runtime planning disabled.');
  const value = supportFields(input, [
    'policy',
    'request',
    'receipt',
    'projectId',
    'privacyNoticeVersion',
    'apiOrigin',
    'adminOrigin',
    'features',
  ]);
  if (value.policy !== 'synthetic-company-runtime-plan-v1')
    throw Error('Explicit runtime plan required.');
  const request = validateCompanyOnboarding(value.request);
  const receipt = validateOnboardingReceipt(value.receipt, request);
  if (
    !request.hostname.endsWith('.invalid') ||
    !request.ownerEmail.endsWith('.invalid') ||
    receipt.hostnameVerifiedAt === null ||
    receipt.storageReadyAt === null ||
    receipt.storageRootId === null ||
    receipt.ownerClaimedBy === null
  )
    throw Error('Activated synthetic company required.');
  const publicOrigin = 'https://' + request.hostname;
  const origin = (source: unknown) => {
    if (typeof source !== 'string') throw Error('Pinned synthetic origin required.');
    const url = new URL(source);
    if (
      url.protocol !== 'https:' ||
      url.origin !== source ||
      url.port ||
      !url.hostname.endsWith('.invalid')
    )
      throw Error('Pinned synthetic origin required.');
    return url.origin;
  };
  const apiOrigin = origin(value.apiOrigin),
    adminOrigin = origin(value.adminOrigin);
  if (new Set([publicOrigin, apiOrigin, adminOrigin]).size !== 3)
    throw Error('Separate application and private API origins required.');
  const core = validateDeploymentBrandCore(
    {
      policy: 'realtor-tenant-manifest-v1',
      slug: request.brand.slug,
      brand: request.brand,
      features: value.features,
    },
    request.brand.slug,
  );
  const manifest = Object.freeze({
    policy: 'realtor-tenant-manifest-v1',
    slug: request.brand.slug,
    brand: core.brand,
    features: core.features,
  });
  const api = validateHostedApiConfig({
    policy: 'realtor-staging-api-v1',
    tenantId: request.tenantId,
    projectId: value.projectId,
    applicationOrigin: apiOrigin,
    privacyNoticeVersion: value.privacyNoticeVersion,
  });
  const gateway = validateNativeCustomerGatewayConfig({
    policy: 'native-customer-gateway-v1',
    projectId: api.projectId,
    tenantId: request.tenantId,
    applicationOrigin: publicOrigin,
    apiOrigin,
  });
  const browser = (applicationOrigin: string) =>
    JSON.stringify({
      projectId: api.projectId,
      tenantId: request.tenantId,
      applicationOrigin,
    });
  // The same presentation binding is used by web, admin and mobile; it grants no database authority.
  const presentationEnvironment = Object.freeze({
    TENANT_SLUG: manifest.slug,
    TENANT_MANIFEST_JSON: JSON.stringify(manifest),
  });
  return Object.freeze({
    policy: 'synthetic-company-runtime-plan-v1',
    operationId: request.operationId,
    tenantId: request.tenantId,
    presentationEnvironment,
    serverEnvironment: Object.freeze({
      web: Object.freeze({
        FIREBASE_BROWSER_CONFIG: browser(publicOrigin),
        HOSTED_CUSTOMER_API_ORIGIN: apiOrigin,
        NATIVE_CUSTOMER_GATEWAY_CONFIG: JSON.stringify(gateway),
        PRIVACY_NOTICE_VERSION: api.privacyNoticeVersion,
      }),
      admin: Object.freeze({
        FIREBASE_BROWSER_CONFIG: browser(adminOrigin),
        HOSTED_STAFF_API_ORIGIN: apiOrigin,
        PRIVACY_NOTICE_VERSION: api.privacyNoticeVersion,
      }),
      api: Object.freeze({
        HOSTED_API_CONFIG: JSON.stringify(api),
        GOOGLE_CLOUD_PROJECT: api.projectId,
      }),
    }),
    mobilePublicBinding: Object.freeze({ tenantId: request.tenantId, gatewayOrigin: publicOrigin }),
    ownerNamespaceBinding: Object.freeze({
      rootId: receipt.storageRootId,
      tenantId: request.tenantId,
      operationId: request.operationId,
      quotas: request.quotas,
    }),
    // Only the primary hostname has an onboarding observation. These are reviewed deployment targets.
    deploymentTargets: Object.freeze({ publicOrigin, adminOrigin, apiOrigin }),
  });
}
