import 'server-only';
import {
  createOperatorBrowserGatewayFrontend,
  readOperatorGatewayEnvironment,
} from '@realtor/api/dist/operator-browser-gateway.js';
import { readFirebaseWebConfig } from '@realtor/browser-auth/config';
export function operatorWebIdentityConfig() {
  try {
    const config = readOperatorGatewayEnvironment(process.env);
    return config
      ? readFirebaseWebConfig(
          process.env.OPERATOR_FIREBASE_WEB_CONFIG,
          config.projectId,
          config.authTenantId,
        )
      : null;
  } catch {
    return null;
  }
}
export async function operatorIdentityBoundary(request: Request) {
  try {
    const config = readOperatorGatewayEnvironment(process.env);
    if (config) return await createOperatorBrowserGatewayFrontend(config)(request);
  } catch {}
  return Response.json(
    { error: 'OPERATOR_UNAVAILABLE' },
    {
      status: 503,
      headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
    },
  );
}
