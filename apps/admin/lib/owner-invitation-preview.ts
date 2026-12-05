import 'server-only';
import { parseCompanySettingsJson, supportFields } from '@realtor/domain';
import { readFirebaseWebConfig } from '@realtor/browser-auth/config';
import { createOwnerBrowserPreview } from '@realtor/api/dist/owner-browser-preview.js';
import { assertHostedCompanyBinding } from './deployment-company';

export const ownerInvitationPreviewConfigured = () =>
  process.env.OWNER_INVITATION_PREVIEW_CONFIG !== undefined;
function settings() {
  const raw = process.env.OWNER_INVITATION_PREVIEW_CONFIG;
  if (
    !raw ||
    raw.length > 4096 ||
    process.env.APP_ENV !== 'synthetic' ||
    process.env.K_SERVICE !== undefined ||
    Object.keys(process.env).some(
      (key) =>
        process.env[key] !== undefined &&
        (/^(HOSTED_|BROWSER_IDENTITY_|STAFF_PREVIEW_|COMPANY_SUPPORT_|SUPPORT_)/.test(key) ||
          ['FIREBASE_BROWSER_CONFIG', 'FIREBASE_AUTH_EMULATOR_HOST'].includes(key)),
    )
  )
    throw Error('Owned owner preview unavailable.');
  const c = supportFields(parseCompanySettingsJson(raw), [
    'policy',
    'applicationOrigin',
    'upstreamOrigin',
    'invitationId',
    'tenantId',
    'projectId',
  ]);
  if (typeof c.projectId !== 'string' || typeof c.tenantId !== 'string')
    throw Error('Invalid owner preview.');
  const company = assertHostedCompanyBinding(process.env, c.tenantId);
  if (company.tenantId !== c.tenantId) throw Error('Explicit company manifest required.');
  const config = readFirebaseWebConfig(process.env.FIREBASE_WEB_CONFIG, c.projectId);
  if (!config) throw Error('Owner sign-in unavailable.');
  const gateway = createOwnerBrowserPreview({
    policy: c.policy,
    applicationOrigin: c.applicationOrigin,
    upstreamOrigin: c.upstreamOrigin,
    invitationId: c.invitationId,
    tenantId: c.tenantId,
    transportToken: process.env.OWNER_INVITATION_PREVIEW_TOKEN,
  });
  return { gateway, config };
}
export function ownerInvitationPreviewPage(invitationId: string) {
  try {
    const { gateway, config } = settings();
    return invitationId === gateway.binding.invitationId
      ? { config, ownerInvitation: gateway.binding }
      : null;
  } catch {
    return null;
  }
}
export async function ownerInvitationPreviewBoundary(request: Request) {
  try {
    return await settings().gateway.handle(request);
  } catch {
    return Response.json(
      { error: 'OWNER_SIGN_IN_UNAVAILABLE' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
