import { supportFields, PLATFORM_SUPPORT_UUID } from './platform-support.js';
const uuid = (v: unknown): string => {
  if (typeof v !== 'string' || !PLATFORM_SUPPORT_UUID.test(v))
    throw Error('Canonical invitation reference required.');
  return v;
};
const time = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 8640000000000000)
    throw Error('Invalid invitation time.');
  return v;
};
export function validateOwnerInvitationDecision(value: unknown) {
  const v = supportFields(value, ['policy', 'operationId', 'decisionId', 'expectedHeadId', 'kind']);
  if (
    v.policy !== 'company-owner-invitation-change-v1' ||
    !['reissue', 'revoke'].includes(v.kind as string)
  )
    throw Error('Explicit invitation decision required.');
  const operationId = uuid(v.operationId),
    decisionId = uuid(v.decisionId),
    expectedHeadId = uuid(v.expectedHeadId);
  if (decisionId === operationId || decisionId === expectedHeadId)
    throw Error('New decision identity required.');
  return Object.freeze({
    policy: 'company-owner-invitation-change-v1' as const,
    operationId,
    decisionId,
    expectedHeadId,
    kind: v.kind as 'reissue' | 'revoke',
  });
}
export type OwnerInvitationDecision = ReturnType<typeof validateOwnerInvitationDecision>;
export function validateOwnerInvitationDecisionReceipt(
  value: unknown,
  expected: OwnerInvitationDecision,
) {
  const v = supportFields(value, [
    'policy',
    'operationId',
    'decisionId',
    'expectedHeadId',
    'kind',
    'createdAt',
    'expiresAt',
  ]);
  if (
    v.policy !== 'company-owner-invitation-decision-v1' ||
    ['operationId', 'decisionId', 'expectedHeadId', 'kind'].some(
      (k) => v[k] !== expected[k as keyof OwnerInvitationDecision],
    )
  )
    throw Error('Original invitation decision mismatch.');
  const createdAt = time(v.createdAt),
    expiresAt = v.expiresAt === null ? null : time(v.expiresAt);
  if (
    expected.kind === 'reissue'
      ? expiresAt === null || expiresAt - createdAt !== 86400000
      : expiresAt !== null
  )
    throw Error('Invalid decision lifetime.');
  return Object.freeze({
    policy: 'company-owner-invitation-decision-v1' as const,
    operationId: expected.operationId,
    decisionId: expected.decisionId,
    expectedHeadId: expected.expectedHeadId,
    kind: expected.kind,
    createdAt,
    expiresAt,
  });
}
export function validateOwnerInvitationStatus(value: unknown, operationId: string) {
  const v = supportFields(value, [
    'policy',
    'operationId',
    'headId',
    'invitationId',
    'createdAt',
    'expiresAt',
    'ownerClaimedBy',
  ]);
  if (v.policy !== 'company-owner-invitation-status-v1' || v.operationId !== uuid(operationId))
    throw Error('Invitation status scope mismatch.');
  const headId = uuid(v.headId),
    invitationId = v.invitationId === null ? null : uuid(v.invitationId),
    createdAt = time(v.createdAt),
    expiresAt = v.expiresAt === null ? null : time(v.expiresAt),
    ownerClaimedBy = v.ownerClaimedBy === null ? null : uuid(v.ownerClaimedBy);
  if (ownerClaimedBy !== null && invitationId === null)
    throw Error('Claimed invitation reference missing.');
  if (
    invitationId === null
      ? expiresAt !== null
      : invitationId !== headId || expiresAt === null || expiresAt - createdAt !== 86400000
  )
    throw Error('Invalid current invitation.');
  return Object.freeze({
    policy: 'company-owner-invitation-status-v1' as const,
    operationId,
    headId,
    invitationId,
    createdAt,
    expiresAt,
    ownerClaimedBy,
  });
}
