import {
  ApiClientError,
  RealtorApiClient,
  type SyntheticReferencePublicPropertyV3,
  type PublicSearchInput,
} from '@realtor/api-client';
import { resolveMobileCompany } from './deployment-company.ts';
import type { TenantBrandConfig } from '@realtor/domain';
import { syntheticCustomerMode } from './synthetic-customer-sign-in.ts';
import { formatKes, kesFromMinor, propertyLinkOrigin } from '@realtor/domain';

export type MobileReferenceConfig =
  | Readonly<{ mode: 'demo' }>
  | Readonly<{ mode: 'error' }>
  | Readonly<{
      mode: 'synthetic-reference-public-v1';
      tenantSlug: string;
      companyBrand?: TenantBrandConfig;
      apiOrigin: string;
      allowLoopbackHttp: boolean;
      propertyLinkOrigin?: string;
      videoMode?: 'synthetic-listing-video-publication-v1';
      floorPlanMode?: 'synthetic-floor-plan-publication-v1';
      photoMode?: 'synthetic-native-v1';
      customerMode?: typeof syntheticCustomerMode;
      pushMode?: 'synthetic-customer-push-v1';
      deletionMode?: 'synthetic-customer-deletion-v1';
      deletionFollowUpMode?: 'synthetic-customer-deletion-follow-up-v1';
    }>;

/** Public build configuration only. A device never receives staff credentials or a tenant override. */
export function resolveMobileReferenceConfig(
  input: unknown,
  tenant: unknown,
  development: boolean,
  configuredBrand?: unknown,
): MobileReferenceConfig {
  if (input === undefined) return Object.freeze({ mode: 'demo' });
  try {
    if (!development || input === null || typeof input !== 'object' || Array.isArray(input))
      throw Error('Unsupported preview');
    const descriptors = Object.getOwnPropertyDescriptors(input);
    const allowed = [
      'mode',
      'apiOrigin',
      'allowLoopbackHttp',
      ...(Object.hasOwn(input, 'propertyLinkOrigin') ? ['propertyLinkOrigin'] : []),
      ...(Object.hasOwn(input, 'videoMode') ? ['videoMode'] : []),
      ...(Object.hasOwn(input, 'floorPlanMode') ? ['floorPlanMode'] : []),
      ...(Object.hasOwn(input, 'photoMode') ? ['photoMode'] : []),
      ...(Object.hasOwn(input, 'customerMode') ? ['customerMode'] : []),
      ...(Object.hasOwn(input, 'pushMode') ? ['pushMode'] : []),
      ...(Object.hasOwn(input, 'deletionMode') ? ['deletionMode'] : []),
      ...(Object.hasOwn(input, 'deletionFollowUpMode') ? ['deletionFollowUpMode'] : []),
    ];
    if (Reflect.ownKeys(input).length !== allowed.length) throw Error('Invalid fields');
    for (const key of Reflect.ownKeys(input))
      if (typeof key !== 'string' || !allowed.includes(key) || !('value' in descriptors[key]!))
        throw Error('Invalid field');
    const mode = descriptors.mode?.value,
      apiOrigin = descriptors.apiOrigin?.value,
      allowLoopbackHttp = descriptors.allowLoopbackHttp?.value;
    if (
      mode !== 'synthetic-reference-public-v1' ||
      typeof apiOrigin !== 'string' ||
      typeof allowLoopbackHttp !== 'boolean'
    )
      throw Error('Invalid configuration');
    let linkOrigin: string | undefined;
    if (Object.hasOwn(input, 'propertyLinkOrigin')) {
      const value: unknown = descriptors.propertyLinkOrigin?.value;
      if (typeof value !== 'string') throw Error('Invalid property link origin');
      linkOrigin = propertyLinkOrigin(value).origin;
    }
    const videoMode = descriptors.videoMode?.value;
    if (Object.hasOwn(input, 'videoMode') && videoMode !== 'synthetic-listing-video-publication-v1')
      throw Error('Invalid video mode');
    const floorPlanMode = descriptors.floorPlanMode?.value;
    if (
      Object.hasOwn(input, 'floorPlanMode') &&
      floorPlanMode !== 'synthetic-floor-plan-publication-v1'
    )
      throw Error('Invalid floor-plan mode');
    const photoMode = descriptors.photoMode?.value;
    if (Object.hasOwn(input, 'photoMode') && photoMode !== 'synthetic-native-v1')
      throw Error('Invalid photo mode');
    const customerMode = descriptors.customerMode?.value;
    if (
      Object.hasOwn(input, 'customerMode') &&
      (customerMode !== syntheticCustomerMode ||
        !allowLoopbackHttp ||
        !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(apiOrigin))
    )
      throw Error('Synthetic customer sign-in requires an owned loopback preview.');
    const pushMode = descriptors.pushMode?.value;
    if (
      Object.hasOwn(input, 'pushMode') &&
      (pushMode !== 'synthetic-customer-push-v1' || customerMode !== syntheticCustomerMode)
    )
      throw Error('Synthetic notification settings require an owned customer preview.');
    const deletionMode = descriptors.deletionMode?.value;
    if (
      Object.hasOwn(input, 'deletionMode') &&
      (deletionMode !== 'synthetic-customer-deletion-v1' || !pushMode)
    )
      throw Error('Synthetic deletion requests require notification preferences.');
    const deletionFollowUpMode = descriptors.deletionFollowUpMode?.value;
    if (
      Object.hasOwn(input, 'deletionFollowUpMode') &&
      (deletionFollowUpMode !== 'synthetic-customer-deletion-follow-up-v1' || !deletionMode)
    )
      throw Error('Deletion progress requires the synthetic deletion preview.');
    const company = resolveMobileCompany(tenant, configuredBrand),
      tenantSlug = company.slug;
    if (company.demoSlug === null && customerMode)
      throw Error('Synthetic customer presets require a named demo company.');
    new RealtorApiClient({
      baseUrl: apiOrigin,
      privacyNoticeVersion: 'mobile-catalogue-read-only',
      allowLoopbackHttp,
    });
    return Object.freeze({
      mode,
      tenantSlug,
      ...(company.brandConfig ? { companyBrand: company.brandConfig } : {}),
      apiOrigin: new URL(apiOrigin).origin,
      allowLoopbackHttp,
      ...(linkOrigin ? { propertyLinkOrigin: linkOrigin } : {}),
      ...(videoMode ? { videoMode } : {}),
      ...(floorPlanMode ? { floorPlanMode } : {}),
      ...(photoMode ? { photoMode } : {}),
      ...(customerMode ? { customerMode } : {}),
      ...(pushMode ? { pushMode } : {}),
      ...(deletionMode ? { deletionMode } : {}),
      ...(deletionFollowUpMode ? { deletionFollowUpMode } : {}),
    });
  } catch {
    return Object.freeze({ mode: 'error' });
  }
}

export interface MobileReferenceItem {
  readonly property: SyntheticReferencePublicPropertyV3;
  readonly location: string;
  readonly base: string;
  readonly recurring: string | null;
  readonly initial: string;
  readonly amenities: readonly Readonly<{ id: string; label: string }>[] | null;
}
export type MobileReferenceResult =
  | Readonly<{ status: 'error'; retryable?: true }>
  | Readonly<{
      status: 'ready';
      items: readonly MobileReferenceItem[];
      mayBeTruncated: boolean;
      searchPage?: Readonly<{
        total: number;
        offset: number;
        limit: number;
        hasMore: boolean;
        maxOffset: number;
      }>;
    }>;

/** One anonymous bounded SDK read. Errors never substitute demo stock or expose transport details. */
export async function loadMobileReferenceCatalogue(
  config: MobileReferenceConfig,
  options: Readonly<{
    signal?: AbortSignal;
    fetch?: typeof globalThis.fetch;
    search?: PublicSearchInput;
  }> = {},
): Promise<MobileReferenceResult> {
  if (config.mode !== 'synthetic-reference-public-v1') return Object.freeze({ status: 'error' });
  try {
    const api = new RealtorApiClient({
      baseUrl: config.apiOrigin,
      allowLoopbackHttp: config.allowLoopbackHttp,
      privacyNoticeVersion: 'mobile-catalogue-read-only',
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
    const page = options.search
      ? await api.searchSyntheticReferencePropertiesV3(options.search, { signal: options.signal })
      : await api.getSyntheticReferencePropertiesV3({
          limit: 100,
          signal: options.signal,
        });
    const items = page.items.map((property) => {
      const attributes = property.reference.attributes;
      return Object.freeze({
        property,
        location: [property.location.area, property.location.town, property.location.county]
          .filter((value) => value !== null)
          .join(', '),
        base: formatKes(kesFromMinor(property.amountMinor)),
        recurring: property.pricing.knownMandatory.recurringSubtotal
          ? formatKes(property.pricing.knownMandatory.recurringSubtotal)
          : null,
        initial: formatKes(property.pricing.knownMandatory.initialSubtotal),
        // Null means legacy absence; an approved empty selection stays an empty list.
        amenities: attributes === null ? null : attributes.amenities,
      });
    });
    return Object.freeze({
      status: 'ready',
      items: Object.freeze(items),
      mayBeTruncated: !('total' in page) && items.length === page.limit,
      ...('total' in page
        ? {
            searchPage: Object.freeze({
              total: page.total,
              offset: page.offset,
              limit: page.limit,
              hasMore: page.hasMore,
              maxOffset: page.maxOffset,
            }),
          }
        : {}),
    });
  } catch (error) {
    if (
      error instanceof ApiClientError &&
      (error.kind === 'NETWORK' ||
        error.kind === 'TIMEOUT' ||
        (error.kind === 'HTTP' &&
          error.status !== undefined &&
          [408, 429, 500, 502, 503, 504].includes(error.status)))
    )
      return Object.freeze({ status: 'error', retryable: true });
    return Object.freeze({ status: 'error' });
  }
}

/** Search only the bounded loaded public page; it cannot discover omitted pages. */
export function searchMobileReferenceItems(items: readonly MobileReferenceItem[], query: string) {
  const term = query.trim().toLocaleLowerCase('en');
  return Object.freeze(
    items.filter((item) => item.location.toLocaleLowerCase('en').includes(term)),
  );
}
