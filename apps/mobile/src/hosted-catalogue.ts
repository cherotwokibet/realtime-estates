import { propertyLinkOrigin, type TenantBrandConfig } from '@realtor/domain';
import { resolveMobileCompany } from './deployment-company.ts';
import { readNativeFirebaseConfig, type NativeFirebaseConfig } from './native-firebase-config.ts';

/** Public transport configuration only. Never carries account credentials or routing headers. */
export interface HostedMobileCatalogueConfig {
  readonly mode: 'hosted-public-catalogue-v1';
  readonly tenantSlug: string;
  readonly tenantId: string;
  readonly apiOrigin: string;
  readonly allowLoopbackHttp: false;
  readonly companyBrand?: TenantBrandConfig;
}
const unavailable = (): never => {
  throw Error('Public catalogue configuration unavailable.');
};
export function readHostedMobileCatalogueConfig(value: unknown): HostedMobileCatalogueConfig {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return unavailable();
  const fields = ['mode', 'tenantSlug', 'tenantId', 'apiOrigin', 'allowLoopbackHttp'];
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const optional = Object.hasOwn(descriptors, 'companyBrand') ? ['companyBrand'] : [];
  if (Reflect.ownKeys(value).length !== fields.length + optional.length) return unavailable();
  for (const key of [...fields, ...optional]) {
    const d = descriptors[key];
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) return unavailable();
  }
  const v = Object.fromEntries([...fields, ...optional].map((k) => [k, descriptors[k]!.value]));
  if (
    v.mode !== 'hosted-public-catalogue-v1' ||
    v.allowLoopbackHttp !== false ||
    typeof v.tenantId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v.tenantId) ||
    typeof v.apiOrigin !== 'string'
  )
    return unavailable();
  const origin = propertyLinkOrigin(v.apiOrigin).origin;
  const company = resolveMobileCompany(v.tenantSlug, v.companyBrand);
  if (company.tenantId !== null && company.tenantId !== v.tenantId) return unavailable();
  return Object.freeze({
    mode: 'hosted-public-catalogue-v1',
    tenantSlug: company.slug,
    tenantId: v.tenantId,
    apiOrigin: origin,
    allowLoopbackHttp: false,
    ...(company.brandConfig ? { companyBrand: company.brandConfig } : {}),
  });
}
/** Select only the explicitly reviewed public origin; the customer gateway is a separate transport. */
export function resolveHostedMobileCatalogue(
  input: NativeFirebaseConfig,
  tenantSlug: string,
  companyBrand?: TenantBrandConfig,
): HostedMobileCatalogueConfig | null {
  const config = readNativeFirebaseConfig(input);
  if (!config) return unavailable();
  if (!config.publicCatalogueOrigin) return null;
  return readHostedMobileCatalogueConfig({
    mode: 'hosted-public-catalogue-v1',
    tenantSlug,
    tenantId: config.tenantId,
    apiOrigin: config.publicCatalogueOrigin,
    allowLoopbackHttp: false,
    ...(companyBrand ? { companyBrand } : {}),
  });
}
