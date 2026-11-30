import 'server-only';
import { currentObservationTime } from './current-observation-time.ts';
import { validateSupportSession } from '@realtor/domain';
import { supportPreviewConfiguration } from './support-preview-configuration.ts';
import { captureRecoveryScope } from './private-recovery-contract.ts';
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
  const raw = await readReferenceJson(r, 4096, signal);
  const session = validateSupportSession(raw, await currentObservationTime(raw, signal));
  return {
    scope: captureRecoveryScope({
      instanceId: config.instanceId,
      tenantId: session.tenantId,
      actorId: session.actorId,
    }),
    checkedAt: session.checkedAt,
    expiresAt: session.expiresAt,
  };
}
