import {
  createFirebaseOperatorBrowserIdentity,
  type FirebaseOperatorBrowserIdentityConfig,
} from './firebase-browser-identity.js';
import { createPostgresOperatorBrowserIdentityStore } from './browser-identity-store.js';
import { createIdentityDatabase } from './identity-database.js';
import { createFirebaseTokenVerifier } from './firebase-identity.js';
import type { HostedDatabaseConfig } from './hosted-database.js';
import type { PlatformRuntimeDatabase } from './platform-database.js';

/** Server construction only. Dedicated storage login; separate attested binding resolver.
 * No environment auto-mount, company tenant fallback or real account enrollment.
 */
export function createFirebaseOperatorBrowserRuntime(
  config: FirebaseOperatorBrowserIdentityConfig,
  storage: { readonly database: HostedDatabaseConfig; readonly encryptionKeyHex: string },
  platform: Pick<PlatformRuntimeDatabase, 'resolveFirebaseOperator'>,
  options: NonNullable<Parameters<typeof createFirebaseTokenVerifier>[2]> = {},
  dependencies: Parameters<typeof createIdentityDatabase>[2] = {},
) {
  if (
    config.mode !== 'synthetic-operator-browser-v1' ||
    'tenantId' in config ||
    process.env.NODE_ENV === 'production'
  )
    throw Error('Operator browser identity is not activated.');
  const now = options.now ?? Date.now;
  const database = createIdentityDatabase(storage.database, 'platform-operator', dependencies);
  const verify = createFirebaseTokenVerifier(
    config,
    (subject) => platform.resolveFirebaseOperator(subject),
    options,
  );
  const bridge = createFirebaseOperatorBrowserIdentity(
    config,
    createPostgresOperatorBrowserIdentityStore(database, storage.encryptionKeyHex),
    verify,
    now,
  );
  return Object.freeze({ ...bridge, close: () => database.close() });
}
