import {
  captureRecoveryScope,
  recoveryId,
  recoveryObject,
  sameRecoveryScope,
  type RecoveryScope,
} from './private-recovery-contract.ts';
export interface ReferenceTransitionRefusalProof {
  readonly policy: 'reference-transition-refusal-proof-v1';
  readonly scope: RecoveryScope;
  readonly operationId: string;
  readonly originalSha256: string;
  readonly status: number;
  readonly serverCode: string;
  readonly requestId: string;
  readonly signature: string;
}
export function transitionRefusalProof(
  input: unknown,
  scope: RecoveryScope,
  operationId: string,
): ReferenceTransitionRefusalProof {
  const r = recoveryObject(input, [
    'policy',
    'scope',
    'operationId',
    'originalSha256',
    'status',
    'serverCode',
    'requestId',
    'signature',
  ]);
  const captured = captureRecoveryScope(r.scope);
  if (
    r.policy !== 'reference-transition-refusal-proof-v1' ||
    !sameRecoveryScope(captured, scope) ||
    recoveryId(r.operationId) !== recoveryId(operationId) ||
    typeof r.originalSha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(r.originalSha256) ||
    ![
      [400, 'INVALID_INPUT'],
      [403, 'FORBIDDEN'],
      [404, 'NOT_FOUND'],
      [409, 'CONFLICT'],
      [422, 'INVALID_STATE'],
    ].some(([status, code]) => r.status === status && r.serverCode === code) ||
    typeof r.signature !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(r.signature)
  )
    throw Error('Invalid refusal proof.');
  return Object.freeze({
    policy: 'reference-transition-refusal-proof-v1',
    scope: captured,
    operationId: recoveryId(r.operationId),
    originalSha256: r.originalSha256,
    status: r.status as number,
    serverCode: r.serverCode as string,
    requestId: recoveryId(r.requestId),
    signature: r.signature,
  });
}
