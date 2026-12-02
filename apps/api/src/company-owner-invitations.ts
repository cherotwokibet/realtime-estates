import {
  validateCompanyOnboarding,
  validateOnboardingReceipt,
  validateOwnerInvitationDecision,
  validateOwnerInvitationDecisionReceipt,
  validateOwnerInvitationStatus,
  type OwnerInvitationDecision,
} from '@realtor/domain';
import {
  issueStaffInvitationSecret,
  type StaffInvitationSecret,
} from './staff-invitation-secret.js';
import type { ProvisioningDatabase } from './provisioning-database.js';
export interface OwnerInvitationChangeOriginal {
  readonly decision: OwnerInvitationDecision;
  readonly invitation: StaffInvitationSecret | null;
}
/** Deliberate new command only. Retain this same original/secret handle through uncertain completion. */
export function prepareOwnerInvitationChange(value: unknown): OwnerInvitationChangeOriginal {
  const decision = validateOwnerInvitationDecision(value);
  return Object.freeze({
    decision,
    invitation: decision.kind === 'reissue' ? issueStaffInvitationSecret() : null,
  });
}
export function createOwnerInvitationController(options: {
  mode?: 'synthetic-company-owner-invitations-v1';
  request: unknown;
  database: ProvisioningDatabase;
}) {
  if (
    options.mode !== 'synthetic-company-owner-invitations-v1' ||
    process.env.NODE_ENV === 'production'
  )
    throw Error('Owner invitation candidate disabled.');
  const request = validateCompanyOnboarding(options.request);
  const check = async () => {
    if (process.env.NODE_ENV === 'production') throw Error('Owner invitation candidate disabled.');
    const result = await options.database.transaction((q) =>
      q.query('SELECT app_provision.read_company_onboarding($1) AS value', [request.operationId]),
    );
    if (result.rows.length !== 1) throw Error('Original company unavailable.');
    validateOnboardingReceipt(result.rows[0]!.value, request);
  };
  return Object.freeze({
    async read() {
      await check();
      const result = await options.database.transaction((q) =>
        q.query('SELECT app_provision.read_company_owner_invitation($1) AS value', [
          request.operationId,
        ]),
      );
      if (result.rows.length !== 1) throw Error('Invitation status unavailable.');
      return validateOwnerInvitationStatus(result.rows[0]!.value, request.operationId);
    },
    async change(original: OwnerInvitationChangeOriginal) {
      const decision = validateOwnerInvitationDecision(original.decision);
      if (decision.operationId !== request.operationId) throw Error('Original company mismatch.');
      const digest = original.invitation?.digest ?? null;
      if (
        decision.kind === 'reissue'
          ? original.invitation?.policy !== 'staff-invitation-secret-v1' ||
            typeof digest !== 'string' ||
            !/^[a-f0-9]{64}$/.test(digest)
          : original.invitation !== null
      )
        throw Error('Original invitation secret required.');
      await check();
      const result = await options.database.transaction((q) =>
        q.query('SELECT app_provision.change_company_owner_invitation($1,$2,$3,$4,$5) AS value', [
          request.operationId,
          decision.decisionId,
          decision.expectedHeadId,
          decision.kind,
          digest,
        ]),
      );
      if (result.rows.length !== 1) throw Error('Invitation decision unavailable.');
      return validateOwnerInvitationDecisionReceipt(result.rows[0]!.value, decision);
    },
  });
}
