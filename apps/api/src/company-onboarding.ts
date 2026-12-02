import { randomBytes } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import {
  validateCompanyOnboarding,
  validateOnboardingReceipt,
  type CompanyOnboarding,
  PLATFORM_SUPPORT_UUID,
} from '@realtor/domain';
import type { ProvisioningDatabase } from './provisioning-database.js';
import type { TransactionDatabase } from './database.js';
import {
  issueStaffInvitationSecret,
  hashStaffInvitationSecret,
  type StaffInvitationSecret,
} from './staff-invitation-secret.js';
import {
  isVerifiedStaffInvitationRecipient,
  type VerifiedStaffInvitationRecipient,
} from './staff-invitation-recipient.js';

export interface CompanyOnboardingOriginal {
  readonly request: CompanyOnboarding;
  readonly challenge: string;
  readonly invitation: StaffInvitationSecret;
}
/** Retain this original through an uncertain registration; no automatic secret generation on retry. */
export function prepareCompanyOnboarding(input: unknown): CompanyOnboardingOriginal {
  return Object.freeze({
    request: validateCompanyOnboarding(input),
    challenge: randomBytes(32).toString('base64url'),
    invitation: issueStaffInvitationSecret(),
  });
}
export interface EmptyCompanyNamespace {
  readonly rootId: string;
  prepare(input: { readonly tenantId: string; readonly operationId: string }): Promise<{
    readonly tenantId: string;
    readonly operationId: string;
    readonly empty: true;
    readonly rootId: string;
  }>;
}
/** Public DNS read only; does not buy a domain, edit DNS or create provider resources. */
export async function readCompanyDomainTxt(hostname: string): Promise<readonly string[]> {
  const resolver = new Resolver();
  const timer = setTimeout(() => resolver.cancel(), 5000);
  try {
    return (await resolver.resolveTxt(hostname)).map((chunks) => chunks.join(''));
  } finally {
    clearTimeout(timer);
    resolver.cancel();
  }
}
/** Explicit owner-controlled workflow. No HTTP route, real account enrollment or cloud activation. */
export function createCompanyOnboardingController(options: {
  mode?: 'synthetic-company-onboarding-v1';
  allowLoopbackHttpForTests?: boolean;
  issuer: string;
  database: ProvisioningDatabase;
  namespace: EmptyCompanyNamespace;
  lookupTxt?: (name: string) => Promise<readonly string[]>;
}) {
  const issuer = new URL(options.issuer);
  if (
    options.mode !== 'synthetic-company-onboarding-v1' ||
    process.env.NODE_ENV === 'production' ||
    (issuer.protocol !== 'https:' &&
      !(
        options.allowLoopbackHttpForTests === true &&
        issuer.protocol === 'http:' &&
        issuer.hostname === '127.0.0.1' &&
        issuer.port
      )) ||
    issuer.username ||
    issuer.password ||
    issuer.search ||
    issuer.hash ||
    issuer.href.replace(/\/$/, '') !== options.issuer
  )
    throw Error('Company onboarding candidate disabled.');
  const namespaceRootId = options.namespace.rootId;
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      namespaceRootId,
    )
  )
    throw Error('Owned namespace root required.');
  const check = () => {
    if (process.env.NODE_ENV === 'production')
      throw Error('Company onboarding candidate disabled.');
  };
  const query = async (request: CompanyOnboarding, sql: string, values: unknown[]) => {
    check();
    const result = await options.database.transaction((q) => q.query(sql, values));
    if (result.rows.length !== 1) throw Error('Onboarding result unavailable.');
    return validateOnboardingReceipt(result.rows[0]!.value, request);
  };
  const read = async (input: unknown) => {
    const request = validateCompanyOnboarding(input);
    return query(request, 'SELECT app_provision.read_company_onboarding($1) AS value', [
      request.operationId,
    ]);
  };
  return Object.freeze({
    read,
    async register(original: CompanyOnboardingOriginal) {
      const request = validateCompanyOnboarding(original.request);
      if (
        !/^[A-Za-z0-9_-]{43}$/.test(original.challenge) ||
        original.invitation.policy !== 'staff-invitation-secret-v1' ||
        !/^[a-f0-9]{64}$/.test(original.invitation.digest)
      )
        throw Error('Original invitation required.');
      return query(request, 'SELECT app_provision.register_company($1,$2,$3,$4) AS value', [
        request,
        options.issuer,
        original.invitation.digest,
        original.challenge,
      ]);
    },
    async prepareNamespace(input: unknown) {
      const request = validateCompanyOnboarding(input),
        current = await read(request);
      if (current.storageReadyAt !== null) {
        if (current.storageRootId !== namespaceRootId)
          throw Error('Configured namespace root changed.');
        return current;
      }
      const observed = await options.namespace.prepare({
        tenantId: request.tenantId,
        operationId: request.operationId,
      });
      if (
        observed.tenantId !== request.tenantId ||
        observed.operationId !== request.operationId ||
        observed.empty !== true ||
        observed.rootId !== namespaceRootId
      )
        throw Error('Empty company namespace not verified.');
      return query(request, 'SELECT app_provision.confirm_company_namespace($1,$2) AS value', [
        request.operationId,
        namespaceRootId,
      ]);
    },
    async verifyHostname(input: unknown) {
      const request = validateCompanyOnboarding(input),
        current = await read(request);
      const expected = `realtor-platform-verification=${request.tenantId}:${request.operationId}:${current.challenge}`;
      const started = Date.now(),
        records = await (options.lookupTxt ?? readCompanyDomainTxt)(
          '_realtor-platform.' + request.hostname,
        );
      if (
        !Number.isSafeInteger(Date.now() - started) ||
        Date.now() - started < 0 ||
        Date.now() - started > 5000 ||
        records.length > 32 ||
        records.filter((value) => value === expected).length !== 1
      )
        throw Error('Current hostname ownership not verified.');
      return query(request, 'SELECT app_provision.confirm_company_hostname($1,$2,$3) AS value', [
        request.operationId,
        request.hostname,
        current.challenge,
      ]);
    },
  });
}
/** Recipient context is issued by the existing verifier, never copied from a request body. */
export function createCompanyOwnerClaim(options: {
  mode?: 'synthetic-company-owner-claim-v1';
  tenantId: string;
  issuer: string;
  database: TransactionDatabase;
}) {
  if (options.mode !== 'synthetic-company-owner-claim-v1' || process.env.NODE_ENV === 'production')
    throw Error('Company owner claim candidate disabled.');
  return async (
    input: unknown,
    secret: unknown,
    principal: VerifiedStaffInvitationRecipient,
    invitationId?: unknown,
  ) => {
    const request = validateCompanyOnboarding(input);
    if (
      process.env.NODE_ENV === 'production' ||
      request.tenantId !== options.tenantId ||
      !isVerifiedStaffInvitationRecipient(principal) ||
      principal.issuer !== options.issuer ||
      principal.recipientEmail !== request.ownerEmail ||
      principal.expiresAt <= Date.now()
    )
      throw Error('Verified invited recipient required.');
    if (
      invitationId !== undefined &&
      (typeof invitationId !== 'string' || !PLATFORM_SUPPORT_UUID.test(invitationId))
    )
      throw Error('Original invitation reference required.');
    const digest = hashStaffInvitationSecret(secret),
      context = {
        tenantId: options.tenantId,
        actorId: principal.actorId,
        correlationId: request.operationId,
      };
    const result = await options.database.transaction(context, async (q) => {
      if (principal.expiresAt <= Date.now()) throw Error('Recipient expired.');
      const rows =
        invitationId === undefined
          ? await q.query('SELECT app_api.claim_company_owner($1,$2,$3,$4) AS value', [
              request.operationId,
              principal.issuer,
              principal.recipientEmail,
              digest,
            ])
          : await q.query('SELECT app_api.claim_company_owner_current($1,$2,$3,$4,$5) AS value', [
              request.operationId,
              invitationId,
              principal.issuer,
              principal.recipientEmail,
              digest,
            ]);
      if (principal.expiresAt <= Date.now() || rows.rows.length !== 1)
        throw Error('Owner claim acknowledgement unavailable.');
      return validateOnboardingReceipt(rows.rows[0]!.value, request);
    });
    if (principal.expiresAt <= Date.now() || result.ownerClaimedBy !== principal.actorId)
      throw Error('Owner claim acknowledgement unavailable.');
    return result;
  };
}
