import 'server-only';
import { currentObservationTime } from './current-observation-time.ts';
import {
  PLATFORM_SUPPORT_UUID,
  supportFields,
  validateSupportApproval,
  validateSupportState,
  parsePlatformSupportJson,
  validateOperatorDirectory,
  validateOperatorSupportRead,
  validateOperatorSupportAuthority,
} from '@realtor/domain';
import { assertPreviewRequest } from './staff-preview-policy.ts';
import { supportPreviewConfiguration } from './support-preview-configuration.ts';
export { supportPreviewConfiguration } from './support-preview-configuration.ts';
import { readSupportRecoveryScope } from './support-authority-server.ts';
import { sameRecoveryScope } from './private-recovery-contract.ts';

type Env = Readonly<Record<string, string | undefined>>;
async function text(body: Request | Response, max: number) {
  const reader = body.body?.getReader();
  if (!reader) throw Error('Empty support response.');
  let total = 0;
  const parts: Uint8Array[] = [];
  try {
    for (;;) {
      const n = await reader.read();
      if (n.done) break;
      total += n.value.length;
      if (total > max) throw Error('Support body limit.');
      parts.push(n.value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    bytes.set(p, offset);
    offset += p.length;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
export async function supportPreviewBoundary(
  request: Request,
  profile: 'company' | 'operator',
  env: Env = process.env,
) {
  const reply = (status: number, payload: unknown) =>
    Response.json(payload, {
      status,
      headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
    });
  let checkingAuthority = false;
  try {
    let config;
    try {
      config = supportPreviewConfiguration(profile, env);
    } catch {
      return reply(404, { error: 'UNAVAILABLE' });
    }
    assertPreviewRequest(request, config.instanceId, request.method === 'GET' ? 'empty' : 'json');
    const url = new URL(request.url);
    let keys: string[] = [];
    url.searchParams.forEach((_v, k) => keys.push(k));
    if (
      url.hash ||
      keys.some((k) => k !== 'grant') ||
      url.searchParams.getAll('grant').length > 1 ||
      request.headers.has('cookie') ||
      request.headers.has('x-actor-id') ||
      request.headers.has('x-tenant-id')
    )
      return reply(400, { error: 'INVALID_REQUEST' });
    if (profile === 'operator' && request.method !== 'GET')
      return reply(405, { error: 'METHOD_NOT_ALLOWED' });
    if (!['GET', 'POST'].includes(request.method))
      return reply(405, { error: 'METHOD_NOT_ALLOWED' });
    let grant = url.searchParams.get('grant'),
      body: unknown,
      action = '';
    if (request.method === 'POST') {
      if (url.search) return reply(400, { error: 'INVALID_REQUEST' });
      const input = supportFields(parsePlatformSupportJson(await text(request, 4096)), [
        'grantId',
        'action',
        'command',
      ]);
      if (input.action !== 'approve' && input.action !== 'revoke') throw Error();
      grant = input.grantId as string;
      action = input.action;
      body =
        action === 'approve'
          ? validateSupportApproval(input.command)
          : supportFields(input.command, []);
    } else if (request.body || request.headers.has('content-type')) throw Error();
    if (grant !== null && (typeof grant !== 'string' || !PLATFORM_SUPPORT_UUID.test(grant)))
      throw Error();
    if (profile === 'company' && !grant) throw Error();
    const path =
      profile === 'company'
        ? '/v1/company/support/' + grant + (action === 'revoke' ? '/revoke' : '')
        : grant
          ? '/v1/platform/support/' + grant
          : '/v1/platform/tenants?limit=25';
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
    checkingAuthority = profile === 'company';
    const initial = checkingAuthority ? await readSupportRecoveryScope(env, fetch, signal) : null;
    checkingAuthority = false;
    const upstream = await fetch(config.origin + path, {
      method: request.method,
      headers: {
        authorization: 'Bearer ' + config.bearerToken,
        accept: 'application/json',
        ...(request.method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(request.method === 'POST' ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal,
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return reply(
        [400, 401, 403, 404, 409, 413, 429].includes(upstream.status) ? upstream.status : 502,
        {
          error: 'SUPPORT_UNAVAILABLE',
          ...(request.method === 'POST' ? { outcome: 'READ_ORIGINAL_BEFORE_RETRY' } : {}),
        },
      );
    }
    if (upstream.headers.get('content-type')?.split(';')[0] !== 'application/json') throw Error();
    const payload = parsePlatformSupportJson(await text(upstream, 65536));
    if (profile === 'company') {
      const data = supportFields(payload, ['policy', 'state']);
      if (data.policy !== 'synthetic-company-support-v1') throw Error();
      const state = validateSupportState(data.state);
      if (state.original.grantId !== grant) throw Error();
      checkingAuthority = true;
      const current = await readSupportRecoveryScope(env, fetch, signal);
      checkingAuthority = false;
      if (
        !initial ||
        state.original.tenantId !== initial.scope.tenantId ||
        signal.aborted ||
        !sameRecoveryScope(initial.scope, current.scope) ||
        Date.now() >= Math.min(initial.expiresAt, current.expiresAt)
      )
        return reply(403, {
          error: 'SUPPORT_UNAVAILABLE',
          ...(request.method === 'POST' ? { outcome: 'READ_ORIGINAL_BEFORE_RETRY' } : {}),
        });
      return reply(200, { policy: data.policy, state });
    }
    if (grant) {
      const captured = validateOperatorSupportRead(payload, grant, Date.now());
      // The API's Node guard predates this process's body buffering. Recheck current authority
      // without issuing another audited summary read or renewing the captured deadline.
      checkingAuthority = true;
      const authority = await fetch(config.origin + path + '/authority', {
        headers: { authorization: 'Bearer ' + config.bearerToken, accept: 'application/json' },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal,
      });
      if (
        authority.status !== 200 ||
        authority.redirected ||
        authority.headers.get('content-type')?.split(';')[0] !== 'application/json'
      ) {
        await authority.body?.cancel();
        return reply(403, { error: 'SUPPORT_UNAVAILABLE' });
      }
      const current = parsePlatformSupportJson(await text(authority, 4096));
      const observed = validateOperatorSupportAuthority(
        current,
        captured,
        await currentObservationTime(current, signal),
      );
      if (
        signal.aborted ||
        Date.now() >= captured.validUntil ||
        Date.now() >= observed.observedUntil
      )
        return reply(403, { error: 'SUPPORT_UNAVAILABLE' });
      checkingAuthority = false;
    } else validateOperatorDirectory(payload, await currentObservationTime(payload, signal));
    return reply(200, payload);
  } catch {
    return reply(checkingAuthority ? 403 : 502, {
      error: 'SUPPORT_UNAVAILABLE',
      ...(request.method === 'POST' ? { outcome: 'READ_ORIGINAL_BEFORE_RETRY' } : {}),
    });
  }
}
