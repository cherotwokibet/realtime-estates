import 'server-only';
import {
  PLATFORM_SUPPORT_UUID,
  supportFields,
  validateSupportApproval,
  validateSupportState,
  parsePlatformSupportJson,
  validateOperatorDirectory,
  validateOperatorSupportRead,
} from '@realtor/domain';
import { assertPreviewRequest, previewConfiguration } from './staff-preview-policy.ts';
type Env = Readonly<Record<string, string | undefined>>;
export function supportPreviewConfiguration(
  profile: 'company' | 'operator',
  env: Env = process.env,
) {
  if (env.SUPPORT_PREVIEW_MODE !== 'synthetic') throw Error('Support preview disabled.');
  return previewConfiguration({
    ...env,
    STAFF_PREVIEW_MODE: 'synthetic',
    STAFF_PREVIEW_API_ORIGIN:
      env[profile === 'company' ? 'SUPPORT_COMPANY_ORIGIN' : 'SUPPORT_OPERATOR_ORIGIN'],
    STAFF_PREVIEW_TOKEN:
      env[profile === 'company' ? 'SUPPORT_COMPANY_TOKEN' : 'SUPPORT_OPERATOR_TOKEN'],
    STAFF_PREVIEW_INSTANCE: env.SUPPORT_PREVIEW_INSTANCE,
  });
}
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
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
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
      return reply(200, { policy: data.policy, state });
    }
    if (grant) validateOperatorSupportRead(payload, grant, Date.now());
    else validateOperatorDirectory(payload);
    return reply(200, payload);
  } catch {
    return reply(502, {
      error: 'SUPPORT_UNAVAILABLE',
      ...(request.method === 'POST' ? { outcome: 'READ_ORIGINAL_BEFORE_RETRY' } : {}),
    });
  }
}
