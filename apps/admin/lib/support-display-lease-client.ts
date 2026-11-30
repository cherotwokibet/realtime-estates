import { currentObservationTime } from './current-observation-time.ts';
import { validateSupportSession } from '@realtor/domain';
import { captureRecoveryScope, recoveryObject } from './private-recovery-contract.ts';
import { readBrowserDecodedJson } from './browser-decoded-json.ts';
export function validateSupportDisplayLease(input: unknown, now: number) {
  const value = recoveryObject(input, ['policy', 'scope', 'checkedAt', 'expiresAt']);
  if (value.policy !== 'support-company-display-v1') throw Error('Support access unavailable.');
  const scope = captureRecoveryScope(value.scope);
  const session = validateSupportSession(
    {
      policy: 'synthetic-company-support-session-v1',
      tenantId: scope.tenantId,
      actorId: scope.actorId,
      checkedAt: value.checkedAt,
      expiresAt: value.expiresAt,
    },
    now,
  );
  return {
    scope,
    checkedAt: new Date(session.checkedAt).toISOString(),
    expiresAt: new Date(session.expiresAt).toISOString(),
  };
}
export async function readSupportDisplayLease(
  instanceId: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
) {
  const path = '/api/support-preview/company/lease',
    combined = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const r = await transport(path, {
    method: 'GET',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: combined,
    headers: { 'x-preview-instance': instanceId },
  });
  if (r.status !== 200 || r.redirected) {
    void r.body?.cancel().catch(() => {});
    throw Error('Support access unavailable.');
  }
  if (r.url) {
    const actual = new URL(r.url);
    if (
      actual.pathname !== path ||
      actual.search ||
      actual.hash ||
      (typeof location !== 'undefined' && actual.origin !== location.origin)
    ) {
      void r.body?.cancel().catch(() => {});
      throw Error('Support access unavailable.');
    }
  }
  const value = await readBrowserDecodedJson(r, 4096, combined);
  return validateSupportDisplayLease(value, await currentObservationTime(value, combined));
}

export function validateObservedSupportDisplayLease(input: unknown, now: number) {
  const v = recoveryObject(input, ['scope', 'checkedAt', 'expiresAt']);
  if (typeof v.checkedAt !== 'string' || typeof v.expiresAt !== 'string')
    throw Error('Support access unavailable.');
  return validateSupportDisplayLease(
    {
      policy: 'support-company-display-v1',
      scope: v.scope,
      checkedAt: Date.parse(v.checkedAt),
      expiresAt: Date.parse(v.expiresAt),
    },
    now,
  );
}
