import { floorPlanRecoveryOriginal } from './floor-plan-sealed-original.ts';
import {
  issueTransitionRefusal,
  confirmTransitionRefusal,
} from './reference-transition-refusal-server.ts';
import { parseReferenceModerationJson } from './reference-moderation-wire.ts';
import {
  referenceTransitionRecoveryOriginal,
  selectedTransitionCatalogue,
} from './reference-transition-sealed-original.ts';
import { enquiryAccessLeaseConfiguration } from './enquiry-preview-server.ts';
import { supportRecoveryRequest } from './support-recovery-server.ts';
import {
  deletionTriageConfiguration,
  deletionPrivacyConfiguration,
} from './deletion-triage-server.ts';
import { recoveryCommand, resolutionKind } from './private-recovery-contract.ts';
import {
  referenceCreationRecoveryOriginal,
  selectedCreationCatalogue,
} from './reference-creation-sealed-original.ts';
import { referenceSuccessorRecoveryOriginal } from './reference-successor-sealed-original.ts';
import { selectedSuccessorCatalogue } from './reference-successor-workspace.ts';
import {
  referenceDraftRecoveryOriginal,
  selectedDraftCatalogue,
} from './reference-draft-sealed-original.ts';
import { validatePrivateOperationResolution } from '@realtor/domain';
import 'server-only';
import { ApiClientError, RealtorApiClient } from '@realtor/api-client';
import { previewConfiguration, assertPreviewRequest } from './staff-preview-policy.ts';
import { readReferenceJson } from './reference-draft-wire.ts';
import { createPrivateRecoveryCipher } from './private-recovery-cipher.ts';
import {
  captureRecoveryScope,
  recoveryKind,
  recoveryObject,
  sameRecoveryScope,
  recoveryLimits,
} from './private-recovery-contract.ts';
const reply = (status: number, body: unknown) =>
  Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store, max-age=0',
      Pragma: 'no-cache',
      Expires: '0',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
/** Explicit developer adapter. No key fallback or production-cookie authority. Resolution is kind-specific. */
export async function privateRecoveryRequest(
  request: Request,
  kindInput: string,
  action: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  transport?: typeof fetch,
) {
  if (kindInput === 'support-consent')
    return supportRecoveryRequest(request, action, env, transport);
  let kind;
  try {
    kind = recoveryKind(kindInput);
    if (action === 'resolve') resolutionKind(kind);
    if (
      !['seal', 'open', 'check', 'resolve'].includes(action) &&
      !(
        kind === 'reference-transition' && ['execute-transition', 'settle-refusal'].includes(action)
      )
    )
      throw Error();
  } catch {
    return reply(404, { error: 'RECOVERY_UNAVAILABLE' });
  }
  if (request.method !== 'POST')
    return new Response(null, {
      status: 405,
      headers: { Allow: 'POST', 'Cache-Control': 'no-store' },
    });
  if (
    ['execute-transition', 'settle-refusal'].includes(action) &&
    env.PRIVATE_RECOVERY_REFERENCE_TRANSITION_EXECUTION_MODE !==
      'synthetic-reference-transition-execution-v1'
  )
    return reply(503, { error: 'RECOVERY_UNAVAILABLE' });
  if (
    kind === 'floor-plan' &&
    (env.PRIVATE_RECOVERY_FLOOR_PLAN_MODE !== 'synthetic-floor-plan-original-v1' ||
      env.STAFF_PREVIEW_REFERENCE !== 'synthetic-reference-draft-v1' ||
      env.STAFF_PREVIEW_FLOOR_PLAN !== 'synthetic-private-floor-plan-v1')
  )
    return reply(503, { error: 'RECOVERY_UNAVAILABLE' });
  const captureRole =
    kind === 'capture-admin' ? 'admin' : kind === 'capture-agent' ? 'agent' : undefined;
  if (
    kind === 'reference-transition' &&
    (env.PRIVATE_RECOVERY_REFERENCE_TRANSITION_MODE !==
      'synthetic-reference-transition-original-v1' ||
      env.STAFF_PREVIEW_REFERENCE !== 'synthetic-reference-draft-v1' ||
      env.STAFF_PREVIEW_REFERENCE_MODERATION !== 'synthetic-reference-transition-v1')
  )
    return reply(503, { error: 'RECOVERY_UNAVAILABLE' });
  if (
    kind === 'reference-draft' &&
    (env.PRIVATE_RECOVERY_REFERENCE_DRAFT_MODE !== 'synthetic-reference-draft-original-v1' ||
      env.STAFF_PREVIEW_REFERENCE !== 'synthetic-reference-draft-v1')
  )
    return reply(503, { error: 'RECOVERY_UNAVAILABLE' });
  if (
    kind === 'reference-creation' &&
    (env.PRIVATE_RECOVERY_REFERENCE_CREATION_MODE !== 'synthetic-reference-creation-original-v1' ||
      env.STAFF_PREVIEW_REFERENCE !== 'synthetic-reference-draft-v1' ||
      env.STAFF_PREVIEW_REFERENCE_MODERATION !== 'synthetic-reference-transition-v1' ||
      env.STAFF_PREVIEW_REFERENCE_CREATION !== 'synthetic-reference-creation-v1')
  )
    return reply(503, { error: 'RECOVERY_UNAVAILABLE' });
  if (
    kind === 'reference-successor' &&
    (env.PRIVATE_RECOVERY_REFERENCE_MODE !== 'synthetic-reference-original-v1' ||
      env.STAFF_PREVIEW_REFERENCE !== 'synthetic-reference-draft-v1' ||
      env.STAFF_PREVIEW_REFERENCE_MODERATION !== 'synthetic-reference-transition-v1' ||
      env.STAFF_PREVIEW_REFERENCE_SUCCESSOR !== 'synthetic-reference-successor-v1')
  )
    return reply(503, { error: 'RECOVERY_UNAVAILABLE' });
  if (
    (kind === 'allocation-creation' || kind === 'allocation-successor') &&
    env.PRIVATE_RECOVERY_ALLOCATION_MODE !== 'synthetic-allocation-original-v1'
  )
    return reply(503, { error: 'RECOVERY_UNAVAILABLE' });
  let config, cipher;
  let captureActorId: string | undefined;
  let reviewerScope: { tenantId: string; reviewerId: string } | undefined;
  try {
    const reviewer =
      kind === 'deletion-privacy'
        ? deletionPrivacyConfiguration(env)
        : kind === 'deletion-triage'
          ? deletionTriageConfiguration(env)
          : undefined;
    const capture = captureRole ? enquiryAccessLeaseConfiguration(captureRole, env) : undefined;
    captureActorId = capture?.actorId;
    config = capture ?? reviewer ?? previewConfiguration(env);
    reviewerScope = reviewer?.scope;
    if (env.PRIVATE_RECOVERY_MODE !== 'synthetic-sealed-original-v1') throw Error();
    cipher = createPrivateRecoveryCipher(env.PRIVATE_RECOVERY_STORAGE_KEY ?? '');
  } catch {
    return reply(503, { error: 'RECOVERY_UNAVAILABLE' });
  }
  try {
    assertPreviewRequest(request, config.instanceId);
  } catch {
    return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
  }
  const url = new URL(request.url);
  if (
    request.url.includes('?') ||
    request.url.includes('#') ||
    [
      'cookie',
      'content-encoding',
      'transfer-encoding',
      'x-actor-id',
      'x-tenant-id',
      'x-role',
      'x-company-id',
      'x-reference-actor',
      'x-reference-tenant',
    ].some((k) => request.headers.has(k))
  )
    return reply(400, { error: 'INVALID_RECOVERY_REQUEST' });
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
  let upstreamDenied: 401 | 403 | null = null;
  const apiFetch: typeof fetch = async (...args) => {
    const response = await (transport ?? fetch)(...args);
    if (response.status === 401 || response.status === 403) {
      upstreamDenied = response.status;
      void response.body?.cancel().catch(() => {});
      throw new ApiClientError('HTTP', 'Recovery authorization unavailable.', {
        status: response.status,
      });
    }
    return response;
  };
  try {
    const client = new RealtorApiClient({
      baseUrl: config.origin,
      privacyNoticeVersion: 'synthetic-private-recovery-v1',
      allowLoopbackHttp: true,
      fetch: apiFetch,
    });
    const options = { bearerToken: config.bearerToken, signal, timeoutMs: 5000 };
    const initial = await client.getCurrentStaffAccessLeaseV2(options);
    const expectedRole =
      kind === 'floor-plan' ||
      kind === 'reference-successor' ||
      kind === 'reference-creation' ||
      kind === 'reference-draft' ||
      kind === 'reference-transition'
        ? initial.role
        : (captureRole ?? 'admin');
    if (kind === 'floor-plan' && !['admin', 'agent'].includes(initial.role))
      return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
    if (initial.role !== expectedRole || (captureActorId && initial.actorId !== captureActorId))
      return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
    const input = recoveryObject(
      await readReferenceJson(
        request,
        recoveryLimits(kind).wire,
        signal,
        kind === 'reference-transition' ? parseReferenceModerationJson : undefined,
      ),
      action === 'check'
        ? ['scope']
        : action === 'settle-refusal'
          ? ['scope', 'envelope', 'proof']
          : ['scope', action === 'seal' || action === 'resolve' ? 'command' : 'envelope'],
    );
    const scope = captureRecoveryScope(input.scope),
      current = await client.getCurrentStaffAccessLeaseV2(options);
    const trusted = {
      instanceId: config.instanceId,
      tenantId: current.tenantId,
      actorId: current.actorId,
    };
    if (
      (reviewerScope &&
        (reviewerScope.tenantId !== current.tenantId ||
          reviewerScope.reviewerId !== current.actorId)) ||
      current.role !== expectedRole ||
      (captureActorId !== undefined && current.actorId !== captureActorId) ||
      !sameRecoveryScope(scope, trusted) ||
      initial.tenantId !== current.tenantId ||
      initial.actorId !== current.actorId ||
      Date.now() >= Date.parse(current.expiresAt)
    )
      return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
    if (kind === 'deletion-privacy' && reviewerScope)
      await client.listDeletionPrivacyQueue({ limit: 1 }, reviewerScope, options);
    const value =
      action === 'check'
        ? { policy: 'private-recovery-ready-v1', scope: trusted, kind }
        : action === 'seal'
          ? cipher.seal(trusted, kind, input.command)
          : action === 'resolve'
            ? validatePrivateOperationResolution(
                await client.resolvePrivateOperation(
                  resolutionKind(kind),
                  recoveryCommand(kind, input.command),
                  options,
                ),
                {
                  kind: resolutionKind(kind),
                  original: input.command,
                  tenantId: trusted.tenantId,
                  actorId: trusted.actorId,
                },
              )
            : cipher.open(trusted, kind, input.envelope);
    if (
      (kind === 'allocation-successor' ||
        kind === 'reference-successor' ||
        kind === 'reference-creation' ||
        kind === 'reference-draft' ||
        kind === 'reference-transition') &&
      action !== 'check'
    ) {
      const command = recoveryCommand(kind, action === 'seal' ? input.command : value);
      if (!('listingId' in command)) throw Error();
      if (
        kind === 'reference-successor' ||
        kind === 'reference-creation' ||
        kind === 'reference-draft' ||
        kind === 'reference-transition'
      ) {
        const original =
          kind === 'reference-transition'
            ? referenceTransitionRecoveryOriginal(command)
            : kind === 'reference-draft'
              ? referenceDraftRecoveryOriginal(command)
              : kind === 'reference-creation'
                ? referenceCreationRecoveryOriginal(command)
                : referenceSuccessorRecoveryOriginal(command);
        if (
          original.policy === 'reference-transition-recovery-original-v1' &&
          original.purpose === 'review' &&
          current.role !== 'admin'
        )
          return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
        const referenceSession = await client.getSyntheticReferenceSessionV3(options);
        if (
          referenceSession.actorId !== current.actorId ||
          referenceSession.tenantId !== current.tenantId
        )
          return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
        const historical = await client.getSyntheticReferenceCatalogueV3(
          original.policy === 'reference-transition-recovery-original-v1'
            ? original.command.review.attributes.catalogueVersion
            : original.command.selection.catalogueVersion,
          options,
        );
        const selected =
          original.policy === 'reference-transition-recovery-original-v1'
            ? selectedTransitionCatalogue(original.command, historical)
            : original.policy === 'reference-draft-recovery-original-v1'
              ? selectedDraftCatalogue(original.command, historical)
              : original.policy === 'reference-creation-recovery-original-v1'
                ? selectedCreationCatalogue(original.command, historical)
                : selectedSuccessorCatalogue(original.command, historical);
        if (JSON.stringify(selected) !== JSON.stringify(original.catalogue))
          return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
      }
      if (kind === 'reference-creation')
        await client.checkSyntheticReferenceCreationRecoveryV3(
          {
            tenantId: trusted.tenantId,
            actorId: trusted.actorId,
            listingId: command.listingId,
            operationId: command.operationId,
          },
          options,
        );
      else await client.getStaffListingV2(command.listingId, options);
      if (kind === 'reference-transition') {
        const original = referenceTransitionRecoveryOriginal(command);
        const protocol = await client.getRevisionProtocolV3(
          command.listingId,
          original.command.revision,
          options,
        );
        if (protocol.protocol !== 'synthetic-reference-v1')
          return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
      }
      const final = await client.getCurrentStaffAccessLeaseV2(options);
      if (
        final.role !== current.role ||
        final.actorId !== current.actorId ||
        final.tenantId !== current.tenantId ||
        Date.now() >= Date.parse(final.expiresAt)
      )
        return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
    }
    if (kind === 'floor-plan' && action !== 'check') {
      const original = floorPlanRecoveryOriginal(action === 'seal' ? input.command : value);
      await client.getStaffListingV2(original.listingId, options);
      const protocol = await client.getRevisionProtocolV3(
        original.listingId,
        original.command.revision,
        options,
      );
      if (protocol.protocol !== 'synthetic-reference-v1')
        return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
      const final = await client.getCurrentStaffAccessLeaseV2(options);
      if (
        final.role !== current.role ||
        final.actorId !== current.actorId ||
        final.tenantId !== current.tenantId ||
        Date.now() >= Date.parse(final.expiresAt)
      )
        return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
    }
    let result: unknown = value;
    if (
      kind === 'reference-transition' &&
      ['execute-transition', 'settle-refusal'].includes(action)
    ) {
      const original = referenceTransitionRecoveryOriginal(value);
      if (action === 'settle-refusal') {
        result = confirmTransitionRefusal(
          env.PRIVATE_RECOVERY_STORAGE_KEY ?? '',
          scope,
          original,
          input.proof,
        );
        let absent = false;
        try {
          await client.getSyntheticReferenceTransitionReceiptV3(
            original.command,
            original.catalogue,
            scope.actorId,
            options,
          );
        } catch (error) {
          if (
            error instanceof ApiClientError &&
            error.kind === 'HTTP' &&
            error.status === 404 &&
            error.serverCode === 'NOT_FOUND' &&
            error.requestId
          )
            absent = true;
          else throw error;
        }
        if (!absent) return reply(409, { error: 'RECOVER_APPLIED_TRANSITION' });
      } else {
        try {
          const receipt = await client.transitionSyntheticReferenceRevisionV3(
            original.command,
            original.catalogue,
            scope.actorId,
            options,
          );
          result = {
            policy: 'reference-transition-execution-v1',
            scope,
            operationId: original.operationId,
            outcome: 'applied',
            receipt,
          };
        } catch (error) {
          if (signal.aborted) throw error;
          let proof: ReturnType<typeof issueTransitionRefusal>;
          try {
            proof = issueTransitionRefusal(
              env.PRIVATE_RECOVERY_STORAGE_KEY ?? '',
              scope,
              original,
              error,
            );
          } catch {
            throw error;
          }
          result = {
            policy: 'reference-transition-execution-v1',
            scope,
            operationId: original.operationId,
            outcome: 'refused',
            proof,
          };
        }
      }
      // A decision or refusal must not leak its retained facts after resource/role loss.
      await client.getStaffListingV2(original.listingId, options);
      const final = await client.getCurrentStaffAccessLeaseV2(options);
      if (
        final.role !== current.role ||
        final.actorId !== current.actorId ||
        final.tenantId !== current.tenantId ||
        Date.now() >= Date.parse(final.expiresAt)
      )
        return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
    }
    if (signal.aborted || Date.now() >= Date.parse(current.expiresAt))
      return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
    return reply(200, result);
  } catch (error) {
    return reply(
      upstreamDenied ??
        (error instanceof ApiClientError
          ? [401, 403].includes(error.status ?? 0)
            ? error.status!
            : 503
          : signal.aborted
            ? 408
            : 400),
      { error: 'RECOVERY_UNAVAILABLE' },
    );
  }
}
