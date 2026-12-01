import 'server-only';
import {
  readCompanySupportGatewayEnvironment,
  createCompanySupportBrowserGatewayFrontend,
} from '@realtor/api/dist/company-support-browser-gateway.js';
import { readFirebaseWebConfig } from '@realtor/browser-auth/config';
export function companySupportGatewayConfigured() {
  return process.env.COMPANY_SUPPORT_GATEWAY_CONFIG !== undefined;
}
export function companySupportWebConfig() {
  try {
    const c = readCompanySupportGatewayEnvironment(process.env);
    return c
      ? readFirebaseWebConfig(
          process.env.COMPANY_SUPPORT_FIREBASE_WEB_CONFIG,
          c.projectId,
          c.authTenantId,
        )
      : null;
  } catch {
    return null;
  }
}
export async function companySupportIdentityBoundary(request: Request) {
  try {
    const c = readCompanySupportGatewayEnvironment(process.env);
    if (c) return await createCompanySupportBrowserGatewayFrontend(c)(request);
  } catch {}
  return Response.json(
    { error: 'COMPANY_SUPPORT_UNAVAILABLE' },
    {
      status: 503,
      headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
    },
  );
}
