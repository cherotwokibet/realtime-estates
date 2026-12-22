import type { MobileCustomerSession } from './customer-session.ts';
import {
  readHostedMobileCatalogueConfig,
  type HostedMobileCatalogueConfig,
} from './hosted-catalogue.ts';
import {
  RealtorApiClient,
  type PublicPropertyV2,
  type PublicSearchInput,
} from '@realtor/api-client';
import { resolveDemoTenantSlug } from '@realtor/demo';

export interface MobilePilotConfig {
  readonly mode: 'synthetic-public-pilot-v1';
  readonly tenantSlug: 'realtime-estates' | 'sample-homes';
  readonly apiOrigin: string;
  readonly allowLoopbackHttp: true;
  readonly customerMode?: 'synthetic-mobile-customer-v1';
}
export type MobilePublicCatalogueConfig = MobilePilotConfig | HostedMobileCatalogueConfig;

/** Explicit guest pilot; no Firebase, staff token or production fallback. */
export function readMobilePilotConfig(
  input: unknown,
  tenant: unknown,
  development: boolean,
): MobilePilotConfig | null {
  if (input === undefined) return null;
  if (
    !development ||
    !['realtime-estates', 'sample-homes'].includes(tenant as string) ||
    !input ||
    typeof input !== 'object' ||
    Object.getPrototypeOf(input) !== Object.prototype
  )
    throw Error('Mobile pilot configuration unavailable.');
  const keys = ['mode', 'apiOrigin', 'allowLoopbackHttp'],
    descriptors = Object.getOwnPropertyDescriptors(input);
  if (
    Reflect.ownKeys(input).some(
      (key) => typeof key !== 'string' || ![...keys, 'customerMode'].includes(key),
    ) ||
    (Object.hasOwn(input, 'customerMode') &&
      (!descriptors.customerMode?.enumerable ||
        !Object.hasOwn(descriptors.customerMode, 'value') ||
        descriptors.customerMode.value !== 'synthetic-mobile-customer-v1')) ||
    keys.some((k) => !descriptors[k]?.enumerable || !Object.hasOwn(descriptors[k]!, 'value'))
  )
    throw Error('Mobile pilot configuration unavailable.');
  const origin = descriptors.apiOrigin!.value;
  const match =
    typeof origin === 'string' && /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(origin);
  if (
    descriptors.mode!.value !== 'synthetic-public-pilot-v1' ||
    descriptors.allowLoopbackHttp!.value !== true ||
    !match ||
    Number(match[1]) > 65535
  )
    throw Error('Mobile pilot configuration unavailable.');
  return Object.freeze({
    mode: 'synthetic-public-pilot-v1',
    tenantSlug: resolveDemoTenantSlug(tenant),
    apiOrigin: origin,
    allowLoopbackHttp: true,
    ...(Object.hasOwn(input, 'customerMode')
      ? { customerMode: 'synthetic-mobile-customer-v1' as const }
      : {}),
  });
}
export async function loadMobilePilotCatalogue(
  config: MobilePublicCatalogueConfig,
  search: PublicSearchInput = {},
  signal?: AbortSignal,
  transport: typeof fetch = fetch,
) {
  if (config.mode === 'hosted-public-catalogue-v1') readHostedMobileCatalogueConfig(config);
  else
    readMobilePilotConfig(
      {
        mode: config.mode,
        apiOrigin: config.apiOrigin,
        allowLoopbackHttp: config.allowLoopbackHttp,
      },
      config.tenantSlug,
      true,
    );
  const api = new RealtorApiClient({
    baseUrl: config.apiOrigin,
    allowLoopbackHttp: config.allowLoopbackHttp,
    privacyNoticeVersion: 'synthetic-staff-notice-v1',
    fetch: transport,
  });
  return api.searchPropertiesV2(search, { signal });
}

/** A fresh anonymous ID-only lookup; never join a private saved row to cached stock. */
export async function readMobilePilotProperty(
  config: MobilePublicCatalogueConfig,
  id: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<{ status: 'found'; property: PublicPropertyV2 } | { status: 'unavailable' | 'error' }> {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
    signal.aborted
  )
    return { status: 'error' };
  try {
    const page = await loadMobilePilotCatalogue(config, { id, limit: 1 }, signal, transport);
    if (signal.aborted) return { status: 'error' };
    if (page.total === 0 && page.items.length === 0) return { status: 'unavailable' };
    const property = page.items[0];
    return page.total === 1 && page.items.length === 1 && property?.id === id
      ? { status: 'found', property }
      : { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}
export function mobilePilotPhotoUrl(
  config: MobilePublicCatalogueConfig,
  property: PublicPropertyV2,
  index: number,
): string | null {
  const photo = property.photos[index];
  if (!photo) return null;
  const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
  const match = new RegExp('^synthetic/' + uuid + '/(' + uuid + ')/(' + uuid + ')\\.webp$').exec(
    photo.key,
  );
  if (!match) return null;
  return (
    config.apiOrigin +
    '/v2/public/listings/' +
    property.id +
    '/revisions/' +
    property.revision +
    '/photos/' +
    match[1] +
    '/' +
    match[2] +
    '.webp'
  );
}

/** Account-scoped navigation may read public data anonymously, but cannot return a late old-account result. */
export async function readMobileSavedProperty(
  config: MobilePublicCatalogueConfig,
  session: MobileCustomerSession,
  id: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
): Promise<{ status: 'found'; property: PublicPropertyV2 } | { status: 'unavailable' | 'error' }> {
  const account = session.snapshot(),
    revision = session.revision();
  if (account.status !== 'ready' || account.phase !== 'idle' || signal.aborted)
    return { status: 'error' };
  const result = await readMobilePilotProperty(config, id, signal, transport);
  const current = session.snapshot();
  return signal.aborted ||
    session.revision() !== revision ||
    current.status !== 'ready' ||
    current.phase !== 'idle'
    ? { status: 'error' }
    : result;
}
