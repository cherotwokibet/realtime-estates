import 'server-only';
import { validateSupportSession } from '@realtor/domain';
import { supportPreviewConfiguration } from './support-preview-server.ts';
import { assertPreviewRequest } from './staff-preview-policy.ts';
import { createPrivateRecoveryCipher } from './private-recovery-cipher.ts';
import {
  captureRecoveryScope,
  recoveryObject,
  sameRecoveryScope,
} from './private-recovery-contract.ts';
import { readReferenceJson } from './reference-draft-wire.ts';
type Env = Readonly<Record<string, string | undefined>>;
export async function readSupportRecoveryScope(
  env: Env = process.env,
  transport: typeof fetch = fetch,
  signal = AbortSignal.timeout(5000),
) {
  const config = supportPreviewConfiguration('company', env);
  const r = await transport(config.origin + '/v1/company/support-session', {
    headers: { authorization: 'Bearer ' + config.bearerToken, accept: 'application/json' },
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
    signal,
  });
  if (
    r.status !== 200 ||
    r.redirected ||
    r.headers.get('content-type')?.split(';')[0] !== 'application/json'
  ) {
    await r.body?.cancel();
    throw Error('Current admin authority unavailable.');
  }
  const session = validateSupportSession(await readReferenceJson(r, 4096, signal), Date.now());
  return {
    scope: captureRecoveryScope({
      instanceId: config.instanceId,
      tenantId: session.tenantId,
      actorId: session.actorId,
    }),
    expiresAt: session.expiresAt,
  };
}
/** Shares the existing authenticated cipher and envelope/store protocol; never trusts browser-selected scope. */
export async function supportRecoveryRequest(
  request: Request,
  action: string,
  env: Env = process.env,
  transport: typeof fetch = fetch,
) {
  const reply = (status: number, body: unknown) =>
    Response.json(body, {
      status,
      headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
    });
  if (!['check', 'seal', 'open'].includes(action))
    return reply(404, { error: 'RECOVERY_UNAVAILABLE' });
  if (request.method !== 'POST') return reply(405, { error: 'RECOVERY_UNAVAILABLE' });
  let phase = 'configuration';
  try {
    const config = supportPreviewConfiguration('company', env);
    if (env.PRIVATE_RECOVERY_MODE !== 'synthetic-sealed-original-v1') throw Error();
    phase = 'same-origin';
    assertPreviewRequest(request, config.instanceId);
    const url = new URL(request.url);
    let bad = false;
    request.headers.forEach((_v, k) => {
      if (
        k.startsWith('x-actor') ||
        k.startsWith('x-tenant') ||
        k.startsWith('x-company') ||
        k.startsWith('if-') ||
        ['cookie', 'content-encoding', 'transfer-encoding', 'x-role', 'range'].includes(k)
      )
        bad = true;
    });
    phase = 'headers';
    if (bad || url.search || url.hash) throw Error();
    phase = 'initial-authority';
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
      initial = await readSupportRecoveryScope(env, transport, signal);
    phase = 'body';
    const input = recoveryObject(
      await readReferenceJson(request, 180000, signal),
      action === 'check' ? ['scope'] : ['scope', action === 'seal' ? 'command' : 'envelope'],
    );
    phase = 'scope';
    const scope = captureRecoveryScope(input.scope);
    if (!sameRecoveryScope(scope, initial.scope)) throw Error();
    phase = 'cipher';
    const cipher = createPrivateRecoveryCipher(env.PRIVATE_RECOVERY_STORAGE_KEY ?? '');
    const value =
      action === 'check'
        ? { policy: 'private-recovery-ready-v1', scope, kind: 'support-consent' }
        : action === 'seal'
          ? cipher.seal(scope, 'support-consent', input.command)
          : cipher.open(scope, 'support-consent', input.envelope);
    phase = 'final-authority';
    const current = await readSupportRecoveryScope(env, transport, signal);
    if (
      signal.aborted ||
      !sameRecoveryScope(initial.scope, current.scope) ||
      Date.now() >= Math.min(initial.expiresAt, current.expiresAt)
    )
      throw Error();
    return reply(200, value);
  } catch {
    if (env.SUPPORT_RECOVERY_DIAGNOSTICS === '1' && env.NODE_ENV === 'development')
      console.warn('Synthetic support recovery refused at ' + phase);
    return reply(403, { error: 'RECOVERY_UNAVAILABLE' });
  }
}
