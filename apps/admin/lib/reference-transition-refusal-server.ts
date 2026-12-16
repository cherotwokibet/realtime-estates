import 'server-only';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { ApiClientError } from '@realtor/api-client';
import { captureRecoveryScope, type RecoveryScope } from './private-recovery-contract.ts';
import {
  referenceTransitionRecoveryOriginal,
  type ReferenceTransitionRecoveryOriginal,
} from './reference-transition-sealed-original.ts';
import {
  transitionRefusalProof,
  type ReferenceTransitionRefusalProof,
} from './reference-transition-refusal-contract.ts';
const digest = (original: ReferenceTransitionRecoveryOriginal) =>
  createHash('sha256')
    .update(JSON.stringify(referenceTransitionRecoveryOriginal(original)))
    .digest('hex');
function signer(keyHex: string) {
  if (!/^[0-9a-f]{64}$/.test(keyHex)) throw Error('Refusal verification unavailable.');
  const key = Buffer.from(keyHex, 'hex');
  return (value: Omit<ReferenceTransitionRefusalProof, 'signature'>) =>
    createHmac('sha256', key)
      .update('reference-transition-refusal-proof-v1\0')
      .update(JSON.stringify(value))
      .digest('base64url');
}
/** A caller flag or a generic HTTP error cannot mint this server-authenticated proof. */
export function issueTransitionRefusal(
  key: string,
  scopeInput: RecoveryScope,
  originalInput: ReferenceTransitionRecoveryOriginal,
  error: unknown,
) {
  if (
    !(error instanceof ApiClientError) ||
    error.kind !== 'HTTP' ||
    error.submissionUncertain ||
    !error.requestId ||
    !error.serverCode ||
    ![
      [400, 'INVALID_INPUT'],
      [403, 'FORBIDDEN'],
      [404, 'NOT_FOUND'],
      [409, 'CONFLICT'],
      [422, 'INVALID_STATE'],
    ].some(([s, c]) => error.status === s && error.serverCode === c)
  )
    throw Error('Transition outcome remains unconfirmed.');
  const scope = captureRecoveryScope(scopeInput),
    original = referenceTransitionRecoveryOriginal(originalInput);
  const value = {
    policy: 'reference-transition-refusal-proof-v1' as const,
    scope,
    operationId: original.operationId,
    originalSha256: digest(original),
    status: error.status!,
    serverCode: error.serverCode,
    requestId: error.requestId,
  };
  return transitionRefusalProof(
    { ...value, signature: signer(key)(value) },
    scope,
    original.operationId,
  );
}
/** Current authorization is checked by the BFF separately; this proves the exact earlier refusal. */
export function confirmTransitionRefusal(
  key: string,
  scope: RecoveryScope,
  originalInput: ReferenceTransitionRecoveryOriginal,
  input: unknown,
) {
  const original = referenceTransitionRecoveryOriginal(originalInput),
    proof = transitionRefusalProof(input, scope, original.operationId);
  const { signature, ...payload } = proof,
    expected = signer(key)(payload);
  if (
    proof.originalSha256 !== digest(original) ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  )
    throw Error('Refusal proof changed.');
  return Object.freeze({
    policy: 'reference-transition-refusal-confirmed-v1' as const,
    scope: captureRecoveryScope(scope),
    operationId: original.operationId,
    originalSha256: proof.originalSha256,
    proofSignature: signature,
  });
}
