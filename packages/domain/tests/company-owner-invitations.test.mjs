import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateOwnerInvitationDecision,
  validateOwnerInvitationDecisionReceipt,
  validateOwnerInvitationStatus,
} from '../dist/index.js';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
test('owner invitation commands and receipts bind exact original references and lifetime without secret or authority extras', () => {
  const original = {
    policy: 'company-owner-invitation-change-v1',
    operationId: id(513001),
    decisionId: id(513002),
    expectedHeadId: id(513001),
    kind: 'reissue',
  };
  const command = validateOwnerInvitationDecision(original);
  original.kind = 'revoke';
  assert.equal(command.kind, 'reissue');
  assert.ok(Object.isFrozen(command));
  for (const patch of [
    { decisionId: command.operationId },
    { expectedHeadId: command.decisionId },
    { kind: 'renew' },
    { actorId: id(1) },
    { secret: 'must refuse' },
  ])
    assert.throws(() => validateOwnerInvitationDecision({ ...command, ...patch }));
  const receipt = {
    ...command,
    policy: 'company-owner-invitation-decision-v1',
    createdAt: 1000,
    expiresAt: 86401000,
  };
  assert.equal(validateOwnerInvitationDecisionReceipt(receipt, command).expiresAt, 86401000);
  for (const patch of [
    { operationId: id(999) },
    { expiresAt: 86401001 },
    { createdAt: Infinity },
    { digest: 'must refuse' },
  ])
    assert.throws(() => validateOwnerInvitationDecisionReceipt({ ...receipt, ...patch }, command));
  const status = {
    policy: 'company-owner-invitation-status-v1',
    operationId: command.operationId,
    headId: command.decisionId,
    invitationId: command.decisionId,
    createdAt: 1000,
    expiresAt: 86401000,
    ownerClaimedBy: null,
  };
  assert.ok(Object.isFrozen(validateOwnerInvitationStatus(status, command.operationId)));
  assert.throws(() =>
    validateOwnerInvitationStatus({ ...status, invitationId: null }, command.operationId),
  );
  assert.throws(() =>
    validateOwnerInvitationStatus({ ...status, headId: id(999) }, command.operationId),
  );
  assert.throws(() =>
    validateOwnerInvitationStatus(
      { ...status, invitationId: null, expiresAt: null, ownerClaimedBy: id(99) },
      command.operationId,
    ),
  );
  assert.equal(
    validateOwnerInvitationStatus(
      { ...status, invitationId: null, expiresAt: null },
      command.operationId,
    ).invitationId,
    null,
  );
});
