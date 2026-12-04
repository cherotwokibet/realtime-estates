import { decodeJwt } from 'jose';
import {
  supportFields,
  validateCompanyOnboarding,
  validateOnboardingReceipt,
  validateStaffInvitationEmail,
  PLATFORM_SUPPORT_UUID,
} from '@realtor/domain';
import { createFirebaseSubjectVerifier, type FirebaseIdentityConfig } from './firebase-identity.js';
import { hashStaffInvitationSecret } from './staff-invitation-secret.js';
import type { ProvisioningDatabase } from './provisioning-database.js';
import type { TransactionDatabase } from './database.js';

/** Explicit owner-only candidate. Verifies a bearer internally; never accepts a claimed UID/actor. */
export function createFirebaseCompanyOwnerClaim(options: {
  mode?: 'synthetic-firebase-company-owner-v1';
  tenantId: string;
  identity: FirebaseIdentityConfig;
  provisioningDatabase: ProvisioningDatabase;
  companyDatabase: TransactionDatabase;
  identityOptions?: Parameters<typeof createFirebaseSubjectVerifier>[1];
  /** Owner-controlled lifecycle guard; never supplied by a recipient request. */
  isAvailable?: () => boolean;
}) {
  if (
    options.mode !== 'synthetic-firebase-company-owner-v1' ||
    process.env.NODE_ENV === 'production' ||
    !PLATFORM_SUPPORT_UUID.test(options.tenantId)
  )
    throw Error('Firebase owner candidate disabled.');
  const identity = Object.freeze({ ...options.identity }),
    issuer = 'https://securetoken.google.com/' + identity.projectId;
  const verify = createFirebaseSubjectVerifier(identity, options.identityOptions);
  return async (input: unknown, invitationId: unknown, secret: unknown, bearer: string) => {
    if (process.env.NODE_ENV === 'production' || options.isAvailable?.() === false)
      throw Error('Firebase owner candidate disabled.');
    const request = validateCompanyOnboarding(input);
    if (
      request.tenantId !== options.tenantId ||
      typeof invitationId !== 'string' ||
      !PLATFORM_SUPPORT_UUID.test(invitationId)
    )
      throw Error('Owner company scope mismatch.');
    // A deferred server-owned source is called only after the bearer and invited email pass.
    const suppliedDigest = typeof secret === 'function' ? null : hashStaffInvitationSecret(secret),
      verified = await verify(bearer, true),
      claims = decodeJwt(bearer);
    const email = validateStaffInvitationEmail(claims.email);
    if (
      claims.sub !== verified.subject.uid ||
      claims.iss !== issuer ||
      claims.aud !== identity.projectId ||
      claims.email_verified !== true ||
      typeof claims.exp !== 'number' ||
      claims.exp * 1000 !== verified.expiresAt ||
      email !== request.ownerEmail
    )
      throw Error('Verified invited Firebase recipient required.');
    const check = () => {
      if (
        process.env.NODE_ENV === 'production' ||
        options.isAvailable?.() === false ||
        verified.expiresAt <= Date.now()
      )
        throw Error('Current verified recipient required.');
    };
    check();
    const digest =
      suppliedDigest ?? hashStaffInvitationSecret(await (secret as () => Promise<unknown>)());
    check();
    const binding = await options.provisioningDatabase.transaction(async (q) => {
      check();
      const result = await q.query(
        'SELECT app_provision.reserve_company_owner_firebase_actor($1,$2,$3,$4,$5,$6,$7) AS value',
        [
          request.operationId,
          invitationId,
          identity.projectId,
          identity.authTenantId ?? '',
          verified.subject.uid,
          email,
          digest,
        ],
      );
      check();
      if (result.rows.length !== 1) throw Error('Owner identity original unavailable.');
      const value = supportFields(result.rows[0]!.value, [
        'policy',
        'operationId',
        'invitationId',
        'tenantId',
        'actorId',
      ]);
      if (
        value.policy !== 'company-owner-firebase-actor-v1' ||
        value.operationId !== request.operationId ||
        value.invitationId !== invitationId ||
        value.tenantId !== request.tenantId ||
        typeof value.actorId !== 'string' ||
        !PLATFORM_SUPPORT_UUID.test(value.actorId)
      )
        throw Error('Owner identity original mismatch.');
      return Object.freeze({ actorId: value.actorId });
    });
    check();
    const receipt = await options.companyDatabase.transaction(
      { tenantId: request.tenantId, actorId: binding.actorId, correlationId: request.operationId },
      async (q) => {
        check();
        const result = await q.query(
          'SELECT app_api.claim_company_owner_firebase($1,$2,$3,$4,$5,$6,$7) AS value',
          [
            request.operationId,
            invitationId,
            identity.projectId,
            identity.authTenantId ?? '',
            verified.subject.uid,
            email,
            digest,
          ],
        );
        check();
        if (result.rows.length !== 1) throw Error('Owner claim original unavailable.');
        const value = validateOnboardingReceipt(result.rows[0]!.value, request);
        if (value.ownerClaimedBy !== binding.actorId) throw Error('Owner claim identity mismatch.');
        return value;
      },
    );
    check();
    return receipt;
  };
}
