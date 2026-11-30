import 'server-only';
import { supportPreviewConfiguration } from './support-preview-configuration.ts';
import { readSupportRecoveryScope } from './support-authority-server.ts';
import { assertPreviewRequest } from './staff-preview-policy.ts';
export async function supportDisplayLeaseRequest(
  request: Request,
  env: Readonly<Record<string, string | undefined>> = process.env,
  transport: typeof fetch = fetch,
) {
  const reply = (status: number, body: unknown) =>
    Response.json(body, {
      status,
      headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
    });
  if (request.method !== 'GET') return reply(405, { error: 'SUPPORT_ACCESS_UNAVAILABLE' });
  try {
    const config = supportPreviewConfiguration('company', env);
    assertPreviewRequest(request, config.instanceId, 'empty');
    const url = new URL(request.url);
    let bad = false;
    request.headers.forEach((_v, k) => {
      if (
        k === 'cookie' ||
        k === 'content-type' ||
        k === 'content-length' ||
        k === 'authorization' ||
        k.startsWith('x-actor') ||
        k.startsWith('x-tenant') ||
        k.startsWith('x-company') ||
        k === 'x-role' ||
        k.startsWith('if-') ||
        k === 'range'
      )
        bad = true;
    });
    if (bad || url.search || url.hash || request.body) throw Error();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
    const observation = await readSupportRecoveryScope(env, transport, signal);
    if (signal.aborted || Date.now() >= observation.expiresAt) throw Error();
    return reply(200, { policy: 'support-company-display-v1', ...observation });
  } catch {
    return reply(403, { error: 'SUPPORT_ACCESS_UNAVAILABLE' });
  }
}
