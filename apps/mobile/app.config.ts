import type { ConfigContext, ExpoConfig } from 'expo/config';
import { propertyLinkOrigin, propertyLinkPathPrefix, previewApplicationId } from '@realtor/domain';
import { parseCompanySettingsJson, validateDeploymentBrandCore } from '@realtor/domain';
import { resolveMobileCompany, mobileCompanyIcon } from './src/deployment-company.ts';
import { resolveMobileReferenceConfig } from './src/reference-catalogue.ts';
import { readNativeFirebaseConfig } from './src/native-firebase-config.ts';
import { readMobilePilotConfig } from './src/pilot-catalogue.ts';

/** Build-time synthetic tenant configuration. No signing keys or provider secrets belong here. */
export default ({ config }: ConfigContext): ExpoConfig => {
  const tenantSlug = process.env.TENANT_SLUG ?? 'realtime-estates';
  const manifest = process.env.TENANT_MANIFEST_JSON;
  if (manifest !== undefined && new TextEncoder().encode(manifest).length > 65536)
    throw Error('Mobile manifest too large.');
  const company = resolveMobileCompany(
    tenantSlug,
    manifest === undefined
      ? undefined
      : validateDeploymentBrandCore(parseCompanySettingsJson(manifest), tenantSlug).brand,
  );
  const brand = company.brand;
  const applicationId = previewApplicationId(tenantSlug);
  const links =
    process.env.MOBILE_PROPERTY_LINK_ORIGIN === undefined
      ? undefined
      : propertyLinkOrigin(process.env.MOBILE_PROPERTY_LINK_ORIGIN);
  if (
    (process.env.MOBILE_APP_ICON !== undefined ||
      process.env.MOBILE_APP_FOREGROUND_ICON !== undefined) &&
    manifest === undefined
  )
    throw Error('Mobile icon overrides require a validated manifest.');
  const icon =
    process.env.MOBILE_APP_ICON === undefined && company.demoSlug !== null
      ? `./assets/icons/${company.demoSlug}.png`
      : mobileCompanyIcon(process.env.MOBILE_APP_ICON);
  const adaptiveIcon =
    process.env.MOBILE_APP_FOREGROUND_ICON === undefined && company.demoSlug !== null
      ? `./assets/icons/${company.demoSlug}-foreground.png`
      : mobileCompanyIcon(process.env.MOBILE_APP_FOREGROUND_ICON);
  const mode = process.env.MOBILE_CATALOGUE_MODE;
  if (process.env.MOBILE_PILOT_CUSTOMER_MODE !== undefined && mode !== 'synthetic-public-pilot-v1')
    throw Error('Pilot customer mode requires the connected public pilot.');
  const pilotVariant = process.env.MOBILE_PILOT_BUILD_VARIANT;
  if (
    pilotVariant !== undefined &&
    (pilotVariant !== 'owned-debug-v1' ||
      mode !== 'synthetic-public-pilot-v1' ||
      process.env.NODE_ENV !== 'development')
  )
    throw Error('Connected native candidates require the explicit development pilot.');
  const connectedCandidate = pilotVariant === 'owned-debug-v1';
  const nativeApplicationId = applicationId + (connectedCandidate ? '.connected' : '');
  const extra: Record<string, unknown> = { ...config.extra, tenantSlug };
  delete extra.mobileReference;
  delete extra.mobilePilot;
  delete extra.nativeFirebase;
  delete extra.companyBrand;
  if (company.brandConfig !== null) extra.companyBrand = company.brandConfig;
  if (
    company.demoSlug === null &&
    mode === undefined &&
    process.env.MOBILE_FIREBASE_CUSTOMER_CONFIG === undefined
  )
    throw Error('New mobile companies require an explicit connected mode.');
  if (process.env.MOBILE_FIREBASE_CUSTOMER_CONFIG !== undefined) {
    if (mode !== undefined || links)
      throw Error('Native account and synthetic catalogue modes must be separate.');
    try {
      if (process.env.MOBILE_FIREBASE_CUSTOMER_CONFIG.length > 4096) throw Error();
      const native = readNativeFirebaseConfig(
        JSON.parse(process.env.MOBILE_FIREBASE_CUSTOMER_CONFIG),
      );
      if (!native || (company.tenantId !== null && native.tenantId !== company.tenantId))
        throw Error();
      extra.nativeFirebase = native;
    } catch {
      throw Error('Invalid native account configuration.');
    }
  }
  if (mode === 'synthetic-public-pilot-v1') {
    if (
      links ||
      process.env.MOBILE_CUSTOMER_MODE !== undefined ||
      process.env.MOBILE_PUSH_MODE !== undefined ||
      process.env.MOBILE_DELETION_MODE !== undefined ||
      process.env.MOBILE_DELETION_FOLLOW_UP_MODE !== undefined ||
      process.env.MOBILE_CATALOGUE_VIDEO !== undefined ||
      process.env.MOBILE_CATALOGUE_FLOOR_PLAN !== undefined ||
      process.env.MOBILE_CATALOGUE_PHOTOS !== undefined ||
      process.env.MOBILE_FIREBASE_CUSTOMER_CONFIG !== undefined
    )
      throw Error('Pilot catalogue flags must be separate.');
    const candidate = {
      mode,
      apiOrigin: process.env.MOBILE_API_ORIGIN,
      allowLoopbackHttp: process.env.MOBILE_ALLOW_LOOPBACK_API === 'true',
      ...(process.env.MOBILE_PILOT_CUSTOMER_MODE === undefined
        ? {}
        : { customerMode: process.env.MOBILE_PILOT_CUSTOMER_MODE }),
    };
    if (
      !readMobilePilotConfig(
        candidate,
        tenantSlug,
        ['development', 'test'].includes(process.env.NODE_ENV ?? ''),
      )
    )
      throw Error('Invalid pilot catalogue.');
    extra.mobilePilot = candidate;
  } else if (mode !== undefined) {
    const candidate = {
      mode,
      ...(links ? { propertyLinkOrigin: links.origin } : {}),
      ...(process.env.MOBILE_CATALOGUE_VIDEO !== undefined
        ? { videoMode: process.env.MOBILE_CATALOGUE_VIDEO }
        : {}),
      ...(process.env.MOBILE_CATALOGUE_FLOOR_PLAN !== undefined
        ? { floorPlanMode: process.env.MOBILE_CATALOGUE_FLOOR_PLAN }
        : {}),
      ...(process.env.MOBILE_CATALOGUE_PHOTOS !== undefined
        ? { photoMode: process.env.MOBILE_CATALOGUE_PHOTOS }
        : {}),
      ...(process.env.MOBILE_CUSTOMER_MODE !== undefined
        ? { customerMode: process.env.MOBILE_CUSTOMER_MODE }
        : {}),
      ...(process.env.MOBILE_PUSH_MODE !== undefined
        ? { pushMode: process.env.MOBILE_PUSH_MODE }
        : {}),
      ...(process.env.MOBILE_DELETION_MODE !== undefined
        ? { deletionMode: process.env.MOBILE_DELETION_MODE }
        : {}),
      ...(process.env.MOBILE_DELETION_FOLLOW_UP_MODE !== undefined
        ? { deletionFollowUpMode: process.env.MOBILE_DELETION_FOLLOW_UP_MODE }
        : {}),
      apiOrigin: process.env.MOBILE_API_ORIGIN,
      allowLoopbackHttp: process.env.MOBILE_ALLOW_LOOPBACK_API === 'true',
    };
    if (
      process.env.MOBILE_ALLOW_LOOPBACK_API !== undefined &&
      !['true', 'false'].includes(process.env.MOBILE_ALLOW_LOOPBACK_API)
    )
      throw Error('Invalid mobile loopback configuration.');
    const resolved = resolveMobileReferenceConfig(
      candidate,
      tenantSlug,
      ['development', 'test'].includes(process.env.NODE_ENV ?? ''),
      company.brandConfig ?? undefined,
    );
    if (resolved.mode !== 'synthetic-reference-public-v1')
      throw Error('Invalid synthetic mobile catalogue configuration.');
    extra.mobileReference = candidate;
  } else if (
    links ||
    process.env.MOBILE_CATALOGUE_VIDEO !== undefined ||
    process.env.MOBILE_CATALOGUE_FLOOR_PLAN !== undefined ||
    process.env.MOBILE_CATALOGUE_PHOTOS !== undefined ||
    process.env.MOBILE_CUSTOMER_MODE !== undefined ||
    process.env.MOBILE_PUSH_MODE !== undefined ||
    process.env.MOBILE_DELETION_MODE !== undefined ||
    process.env.MOBILE_DELETION_FOLLOW_UP_MODE !== undefined ||
    process.env.MOBILE_API_ORIGIN !== undefined ||
    process.env.MOBILE_ALLOW_LOOPBACK_API !== undefined
  ) {
    throw Error('An explicit mobile catalogue mode is required.');
  }
  return {
    ...config,
    name: `${brand.name}${connectedCandidate ? ' Connected' : ''} Preview`,
    slug: `${tenantSlug}-${connectedCandidate ? 'connected-' : ''}preview`,
    scheme: `${tenantSlug}-${connectedCandidate ? 'connected-' : ''}preview`,
    icon,
    android: {
      ...config.android,
      package: nativeApplicationId,
      ...(links
        ? {
            intentFilters: [
              ...(config.android?.intentFilters ?? []),
              {
                action: 'VIEW',
                autoVerify: true,
                category: ['BROWSABLE', 'DEFAULT'],
                data: [
                  { scheme: 'https', host: links.hostname, pathPrefix: propertyLinkPathPrefix },
                ],
              },
            ],
          }
        : {}),
      adaptiveIcon: {
        ...config.android?.adaptiveIcon,
        foregroundImage: adaptiveIcon,
        backgroundColor: brand.primary,
      },
    },
    ios: {
      ...config.ios,
      bundleIdentifier: nativeApplicationId,
      ...(links
        ? {
            associatedDomains: [
              ...new Set([...(config.ios?.associatedDomains ?? []), 'applinks:' + links.hostname]),
            ],
          }
        : {}),
    },
    extra,
  };
};
