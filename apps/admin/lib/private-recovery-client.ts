import { referenceTransitionRecoveryOriginal } from './reference-transition-sealed-original.ts';
import { transitionRefusalProof } from './reference-transition-refusal-contract.ts';
import {
  validatePrivateOperationResolution,
  validateSyntheticReferenceTransitionReceipt,
} from '@realtor/domain';
import { ApiClientError } from '@realtor/api-client';
import {
  captureRecoveryScope,
  recoveryObject,
  resolutionKind,
  sameRecoveryScope,
  recoveryKind,
  recoveryCommand,
  recoveryEnvelope,
  recoveryLimits,
  type RecoveryScope,
  type RecoveryKind,
} from './private-recovery-contract.ts';
import { readBrowserDecodedJson } from './browser-decoded-json.ts';
export function createPrivateRecoveryClient(
  inputScope: RecoveryScope,
  inputKind: RecoveryKind,
  transport: typeof fetch = fetch,
  onAccessDenied?: () => void,
) {
  const scope = captureRecoveryScope(inputScope),
    kind = recoveryKind(inputKind);
  async function request(
    action: 'seal' | 'open' | 'check' | 'resolve' | 'execute-transition' | 'settle-refusal',
    value: unknown,
    caller: AbortSignal,
  ) {
    const signal = AbortSignal.any([caller, AbortSignal.timeout(5000)]),
      path = '/api/private-workspace/recovery/' + kind + '/' + action;
    if (signal.aborted) throw new ApiClientError('CANCELLED', 'Recovery unavailable.');
    const response = await transport(path, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal,
      headers: { 'X-Preview-Instance': scope.instanceId, 'Content-Type': 'application/json' },
      body: JSON.stringify(
        action === 'check'
          ? { scope }
          : action === 'settle-refusal'
            ? { scope, ...(value as { envelope: unknown; proof: unknown }) }
            : {
                scope,
                [action === 'seal' || action === 'resolve' ? 'command' : 'envelope']: value,
              },
      ),
    });
    if (response.status === 401 || response.status === 403) onAccessDenied?.();
    if (response.status !== 200 || response.redirected) {
      void response.body?.cancel().catch(() => {});
      throw new ApiClientError('HTTP', 'Recovery unavailable.', { status: response.status });
    }
    if (response.url) {
      const actual = new URL(response.url);
      if (
        actual.pathname !== path ||
        response.url.includes('?') ||
        response.url.includes('#') ||
        actual.username ||
        actual.password ||
        (typeof location !== 'undefined' && actual.origin !== location.origin)
      ) {
        void response.body?.cancel().catch(() => {});
        throw Error('Recovery target changed.');
      }
    }
    const data = await readBrowserDecodedJson(response, recoveryLimits(kind).wire, signal);
    if (signal.aborted) throw Error('Recovery cancelled.');
    return data;
  }
  return Object.freeze({
    async executeTransition(originalInput: unknown, inputEnvelope: unknown, signal: AbortSignal) {
      if (kind !== 'reference-transition') throw Error('Transition execution unavailable.');
      const original = referenceTransitionRecoveryOriginal(originalInput),
        envelope = recoveryEnvelope(inputEnvelope, scope, kind);
      if (envelope.operationId !== original.operationId)
        throw Error('Transition original changed.');
      try {
        const retained = referenceTransitionRecoveryOriginal(
          await request('open', envelope, signal),
        );
        if (JSON.stringify(retained) !== JSON.stringify(original))
          throw Error('Encrypted transition original changed.');
        const raw = await request('execute-transition', envelope, signal);
        const outcome = Object.getOwnPropertyDescriptor(raw ?? {}, 'outcome')?.value;
        const r = recoveryObject(raw, [
          'policy',
          'scope',
          'operationId',
          'outcome',
          outcome === 'applied' ? 'receipt' : 'proof',
        ]);
        if (
          r.policy !== 'reference-transition-execution-v1' ||
          !sameRecoveryScope(captureRecoveryScope(r.scope), scope) ||
          r.operationId !== original.operationId
        )
          throw Error('Transition result changed.');
        if (r.outcome === 'applied')
          return Object.freeze({
            outcome: 'applied' as const,
            receipt: validateSyntheticReferenceTransitionReceipt(
              r.receipt,
              original.command,
              original.catalogue,
              scope.actorId,
            ),
          });
        if (r.outcome === 'refused')
          return Object.freeze({
            outcome: 'refused' as const,
            proof: transitionRefusalProof(r.proof, scope, original.operationId),
          });
        throw Error('Unconfirmed transition result.');
      } catch (error) {
        throw new ApiClientError(
          error instanceof ApiClientError ? error.kind : 'INVALID_RESPONSE',
          'Transition outcome remains unconfirmed.',
          {
            ...(error instanceof ApiClientError && error.status !== undefined
              ? { status: error.status }
              : {}),
            submissionUncertain: true,
          },
        );
      }
    },
    async confirmTransitionRefusal(
      originalInput: unknown,
      inputEnvelope: unknown,
      inputProof: unknown,
      signal: AbortSignal,
    ) {
      if (kind !== 'reference-transition') throw Error('Transition settlement unavailable.');
      const original = referenceTransitionRecoveryOriginal(originalInput),
        envelope = recoveryEnvelope(inputEnvelope, scope, kind),
        proof = transitionRefusalProof(inputProof, scope, original.operationId);
      if (envelope.operationId !== original.operationId)
        throw Error('Transition original changed.');
      const retained = referenceTransitionRecoveryOriginal(await request('open', envelope, signal));
      if (JSON.stringify(retained) !== JSON.stringify(original))
        throw Error('Encrypted transition original changed.');
      const r = recoveryObject(await request('settle-refusal', { envelope, proof }, signal), [
        'policy',
        'scope',
        'operationId',
        'originalSha256',
        'proofSignature',
      ]);
      if (
        r.policy !== 'reference-transition-refusal-confirmed-v1' ||
        !sameRecoveryScope(captureRecoveryScope(r.scope), scope) ||
        r.operationId !== original.operationId ||
        r.originalSha256 !== proof.originalSha256 ||
        r.proofSignature !== proof.signature
      )
        throw Error('Refusal settlement changed.');
      return Object.freeze({
        policy: 'reference-transition-refusal-confirmed-v1' as const,
        operationId: original.operationId,
      });
    },
    async resolve(input: unknown, signal: AbortSignal) {
      const terminalKind = resolutionKind(kind);
      const original = recoveryCommand(kind, input);
      return validatePrivateOperationResolution(await request('resolve', original, signal), {
        kind: terminalKind,
        original,
        tenantId: scope.tenantId,
        actorId: scope.actorId,
      });
    },
    async check(signal: AbortSignal) {
      const row = recoveryObject(await request('check', undefined, signal), [
        'policy',
        'scope',
        'kind',
      ]);
      if (
        row.policy !== 'private-recovery-ready-v1' ||
        row.kind !== kind ||
        !sameRecoveryScope(captureRecoveryScope(row.scope), scope)
      )
        throw Error('Recovery readiness changed.');
    },

    async seal(input: unknown, signal: AbortSignal) {
      const command = recoveryCommand(kind, input);
      const envelope = recoveryEnvelope(await request('seal', command, signal), scope, kind);
      if (envelope.operationId !== command.operationId) throw Error('Recovery operation changed.');
      return envelope;
    },
    async open(input: unknown, signal: AbortSignal) {
      const envelope = recoveryEnvelope(input, scope, kind);
      const command = recoveryCommand(kind, await request('open', envelope, signal));
      if (command.operationId !== envelope.operationId) throw Error('Recovery operation changed.');
      return command;
    },
  });
}
