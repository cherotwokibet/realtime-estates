import 'server-only';
import { previewConfiguration } from './staff-preview-policy.ts';
type Env = Readonly<Record<string, string | undefined>>;
export function supportPreviewConfiguration(
  profile: 'company' | 'operator',
  env: Env = process.env,
) {
  if (env.SUPPORT_PREVIEW_MODE !== 'synthetic') throw Error('Support preview disabled.');
  return previewConfiguration({
    ...env,
    STAFF_PREVIEW_MODE: 'synthetic',
    STAFF_PREVIEW_API_ORIGIN:
      env[profile === 'company' ? 'SUPPORT_COMPANY_ORIGIN' : 'SUPPORT_OPERATOR_ORIGIN'],
    STAFF_PREVIEW_TOKEN:
      env[profile === 'company' ? 'SUPPORT_COMPANY_TOKEN' : 'SUPPORT_OPERATOR_TOKEN'],
    STAFF_PREVIEW_INSTANCE: env.SUPPORT_PREVIEW_INSTANCE,
  });
}
