import 'server-only';
import { ApiClientError, RealtorApiClient } from '@realtor/api-client';
import { previewConfiguration } from './staff-preview-policy.ts';
/** Return current public catalogue and stale-session scope; keep all bearer data server-only. */
export async function readReferenceCreationScreen(
  env: Readonly<Record<string, string | undefined>> = process.env,
  transport?: typeof fetch,
) {
  const config = previewConfiguration(env);
  if (
    env.STAFF_PREVIEW_REFERENCE !== 'synthetic-reference-draft-v1' ||
    env.STAFF_PREVIEW_REFERENCE_CREATION !== 'synthetic-reference-creation-v1'
  )
    throw Error('Creation unavailable.');
  const client = new RealtorApiClient({
    baseUrl: config.origin,
    privacyNoticeVersion: 'synthetic-preview-v1',
    allowLoopbackHttp: true,
    fetch: async (...args) => {
      const response = await (transport ?? fetch)(...args);
      if (response.status === 401 || response.status === 403) {
        void response.body?.cancel().catch(() => {});
        throw new ApiClientError('HTTP', 'Reference access unavailable.', {
          status: response.status,
        });
      }
      return response;
    },
  });
  const options = { bearerToken: config.bearerToken, timeoutMs: 10000 };
  const current = await client.getSyntheticReferenceSessionV3(options);
  let catalogue = null;
  try {
    catalogue = await client.getSyntheticReferenceCatalogueV3('current', options);
  } catch (error) {
    if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0)) throw error;
  }
  return Object.freeze({
    identity: Object.freeze({
      instanceId: config.instanceId,
      tenantId: current.tenantId,
      actorId: current.actorId,
    }),
    catalogue,
  });
}
