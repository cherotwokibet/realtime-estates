import 'server-only';
import { currentObservationTime, ObservationTimeError } from './current-observation-time.ts';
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
  let phase = 'configuration',
    status: number | null = null;
  try {
    const config = supportPreviewConfiguration('company', env);
    phase = 'transport';
    const r = await transport(config.origin + '/v1/company/support-session', {
      headers: { authorization: 'Bearer ' + config.bearerToken, accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      signal,
    });
    phase = 'http';
    status = r.status;
    if (
      r.status !== 200 ||
      r.redirected ||
      r.headers.get('content-type')?.split(';')[0] !== 'application/json'
    ) {
      await r.body?.cancel();
      throw Error('Current admin authority unavailable.');
    }
    phase = 'body';
    const raw = await readReferenceJson(r, 4096, signal);
    phase = 'clock';
    const now = await currentObservationTime(raw, signal);
    phase = 'validation';
    const session = validateSupportSession(raw, now);
    return {
      scope: captureRecoveryScope({
        instanceId: config.instanceId,
        tenantId: session.tenantId,
        actorId: session.actorId,
      }),
      checkedAt: session.checkedAt,
      expiresAt: session.expiresAt,
    };
  } catch (error) {
    if (env.NODE_ENV === 'development' && env.SUPPORT_RECOVERY_DIAGNOSTICS === '1')
      console.warn(
        'Owned support authority refusal: ' +
          JSON.stringify({
            phase,
            reason: error instanceof ObservationTimeError ? error.reason : 'unavailable',
            leadMs: error instanceof ObservationTimeError ? error.leadMs : null,
            elapsedMs: error instanceof ObservationTimeError ? error.elapsedMs : null,
            status,
          }),
      );
    throw error;
  }
}
