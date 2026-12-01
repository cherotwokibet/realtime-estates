import { AuthenticationError, parseBearerHeader, type VerifiedIdentity } from './auth.js';
import {
  createFirebaseTokenVerifier,
  type FirebaseActorResolver,
  type FirebaseIdentityConfig,
} from './firebase-identity.js';
import { createFirebaseApiActorResolver } from './hosted-api.js';
import type { TransactionDatabase } from './database.js';
import type { PlatformRuntimeDatabase } from './platform-database.js';
interface BindingConfig {
  readonly mode?: 'synthetic-support-firebase-binding-v1';
  readonly firebase: FirebaseIdentityConfig;
}
type VerificationOptions = NonNullable<Parameters<typeof createFirebaseTokenVerifier>[2]>;
function authorization(
  input: BindingConfig,
  resolve: FirebaseActorResolver,
  options: VerificationOptions,
) {
  if (
    input.mode !== 'synthetic-support-firebase-binding-v1' ||
    process.env.NODE_ENV === 'production'
  )
    throw Error('Support Firebase binding is not activated.');
  const verify = createFirebaseTokenVerifier(input.firebase, resolve, options);
  const now = options.now ?? Date.now;
  return async (request: Request): Promise<VerifiedIdentity> => {
    try {
      if (process.env.NODE_ENV === 'production') throw new AuthenticationError();
      let bad = false;
      request.headers.forEach((_v, k) => {
        if (
          k === 'cookie' ||
          k === 'x-role' ||
          k.startsWith('x-actor') ||
          k.startsWith('x-tenant') ||
          k.startsWith('x-company') ||
          k.startsWith('x-platform')
        )
          bad = true;
      });
      if (bad) throw new AuthenticationError();
      const result = await verify(
        parseBearerHeader(request.headers.get('authorization') ?? undefined),
      );
      const finished = now();
      if (!Number.isSafeInteger(finished) || finished < 0 || result.expiresAt <= finished)
        throw new AuthenticationError();
      return Object.freeze({ actorId: result.actorId, expiresAt: result.expiresAt });
    } catch {
      throw new AuthenticationError();
    }
  };
}
/** Server construction only. Uses the isolated platform profile and separate active operator bindings. */
export function createFirebasePlatformSupportAuthorization(
  input: BindingConfig,
  database: Pick<PlatformRuntimeDatabase, 'resolveFirebaseOperator'>,
  options: VerificationOptions = {},
) {
  return authorization(input, (subject) => database.resolveFirebaseOperator(subject), options);
}
/** Fixed-company membership lookup; subsequent consent commands still require a current SQL admin role. */
export function createFirebaseCompanySupportAuthorization(
  input: BindingConfig & { readonly tenantId: string },
  database: TransactionDatabase,
  options: VerificationOptions = {},
) {
  return authorization(input, createFirebaseApiActorResolver(database, input.tenantId), options);
}
