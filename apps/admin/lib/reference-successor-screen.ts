import 'server-only';
import { ApiClientError, RealtorApiClient } from '@realtor/api-client';
import { previewConfiguration } from './staff-preview-policy.ts';

/** Current identity/context only; terminal eligibility must not prevent local original recovery. */
export async function readReferenceSuccessorScreen(
  listingId: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  transport?: typeof fetch,
) {
  const config = previewConfiguration(env);
  if (
    env.STAFF_PREVIEW_REFERENCE !== 'synthetic-reference-draft-v1' ||
    env.STAFF_PREVIEW_REFERENCE_MODERATION !== 'synthetic-reference-transition-v1' ||
    env.STAFF_PREVIEW_REFERENCE_SUCCESSOR !== 'synthetic-reference-successor-v1'
  )
    throw Error('Successor unavailable.');
  const client = new RealtorApiClient({
    baseUrl: config.origin,
    privacyNoticeVersion: 'synthetic-preview-v1',
    allowLoopbackHttp: true,
    fetch: async (...args) => {
      const response = await (transport ?? fetch)(...args);
      // Raw denial is authoritative even when its error body is absent or malformed.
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
  const listing = await client.getStaffListingV2(listingId, options);
  let catalogue = null;
  try {
    catalogue = await client.getSyntheticReferenceCatalogueV3('current', options);
  } catch (error) {
    if (error instanceof ApiClientError && [401, 403].includes(error.status ?? 0)) throw error;
  }

  return Object.freeze({
    scope: Object.freeze({
      instanceId: config.instanceId,
      tenantId: current.tenantId,
      actorId: current.actorId,
      listingId,
    }),
    listing,
    catalogue,
  });
}
