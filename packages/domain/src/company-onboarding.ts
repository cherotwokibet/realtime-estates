import { validateTenantBrandConfig } from './branding.js';
import { supportFields, PLATFORM_SUPPORT_UUID } from './platform-support.js';
import { validateStaffInvitationEmail } from './staff-invitations.js';

export function companyHostname(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 253 ||
    value !== value.toLowerCase() ||
    !value.includes('.') ||
    !value
      .split('.')
      .every((label) => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) ||
    !/^[a-z]{2,63}$/.test(value.split('.').at(-1)!)
  )
    throw Error('Canonical DNS hostname required.');
  return value;
}
const uuid = (value: unknown): string => {
  if (typeof value !== 'string' || !PLATFORM_SUPPORT_UUID.test(value))
    throw Error('Canonical onboarding reference required.');
  return value;
};
export function validateCompanyQuotas(value: unknown) {
  const q = supportFields(value, ['maxListings', 'maxStaff', 'maxMediaRegistrations']);
  const bound = (key: string, max: number) => {
    const n = q[key];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1 || n > max)
      throw Error('Invalid company capacity.');
    return n;
  };
  return Object.freeze({
    maxListings: bound('maxListings', 100000),
    maxStaff: bound('maxStaff', 10000),
    maxMediaRegistrations: bound('maxMediaRegistrations', 1000000),
  });
}
/** Public configuration and recipient address only; never credentials, roles or existing data. */
export function validateCompanyOnboarding(value: unknown) {
  const v = supportFields(value, [
    'policy',
    'operationId',
    'tenantId',
    'brand',
    'hostname',
    'ownerEmail',
    'quotas',
  ]);
  if (v.policy !== 'company-onboarding-v1') throw Error('Invalid company onboarding policy.');
  const tenantId = uuid(v.tenantId),
    operationId = uuid(v.operationId),
    brand = validateTenantBrandConfig(v.brand);
  if (brand.tenantId !== tenantId || operationId === tenantId)
    throw Error('Onboarding company mismatch.');
  return Object.freeze({
    policy: 'company-onboarding-v1' as const,
    operationId,
    tenantId,
    brand,
    hostname: companyHostname(v.hostname),
    ownerEmail: validateStaffInvitationEmail(v.ownerEmail),
    quotas: validateCompanyQuotas(v.quotas),
  });
}
export type CompanyOnboarding = ReturnType<typeof validateCompanyOnboarding>;
export function validateOnboardingReceipt(value: unknown, expected: CompanyOnboarding) {
  const v = supportFields(value, [
    'policy',
    'operationId',
    'tenantId',
    'request',
    'storageNamespace',
    'storageRootId',
    'challenge',
    'createdAt',
    'invitationExpiresAt',
    'hostnameVerifiedAt',
    'storageReadyAt',
    'ownerClaimedBy',
  ]);
  if (
    v.policy !== 'company-onboarding-receipt-v1' ||
    v.operationId !== expected.operationId ||
    v.tenantId !== expected.tenantId ||
    JSON.stringify(validateCompanyOnboarding(v.request)) !== JSON.stringify(expected) ||
    v.storageNamespace !== expected.tenantId ||
    typeof v.challenge !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(v.challenge)
  )
    throw Error('Onboarding receipt mismatch.');
  for (const key of ['createdAt', 'invitationExpiresAt'])
    if (
      typeof v[key] !== 'number' ||
      !Number.isSafeInteger(v[key]) ||
      (v[key] as number) < 0 ||
      (v[key] as number) > 8640000000000000
    )
      throw Error('Invalid onboarding time.');
  const createdAt = v.createdAt as number,
    invitationExpiresAt = v.invitationExpiresAt as number;
  if (invitationExpiresAt - createdAt !== 86400000) throw Error('Invalid invitation lifetime.');
  const storageRootId = v.storageRootId === null ? null : uuid(v.storageRootId);
  if ((v.storageReadyAt === null) !== (storageRootId === null))
    throw Error('Namespace root observation missing.');
  const hostnameVerifiedAt = v.hostnameVerifiedAt;
  if (
    v.storageReadyAt !== null &&
    (typeof v.storageReadyAt !== 'number' ||
      !Number.isSafeInteger(v.storageReadyAt) ||
      v.storageReadyAt < createdAt)
  )
    throw Error('Invalid namespace observation.');
  if (
    hostnameVerifiedAt !== null &&
    (typeof hostnameVerifiedAt !== 'number' ||
      !Number.isSafeInteger(hostnameVerifiedAt) ||
      hostnameVerifiedAt < createdAt)
  )
    throw Error('Invalid hostname observation.');
  return Object.freeze({
    policy: v.policy,
    operationId: expected.operationId,
    tenantId: expected.tenantId,
    request: expected,
    storageNamespace: expected.tenantId,
    storageRootId,
    challenge: v.challenge,
    createdAt,
    invitationExpiresAt,
    hostnameVerifiedAt: hostnameVerifiedAt as number | null,
    storageReadyAt: v.storageReadyAt as number | null,
    ownerClaimedBy: v.ownerClaimedBy === null ? null : uuid(v.ownerClaimedBy),
  });
}
