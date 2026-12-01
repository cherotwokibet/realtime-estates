import { randomUUID } from 'node:crypto';
import type { VerifiedIdentity } from './auth.js';
import type { TransactionQuery } from './database.js';
import { bindPrivateResponseRelease } from './private-response-release.js';

/** Separate server-bound profile; ordinary company TransactionDatabase is intentionally incompatible. */
export interface PlatformTransactionDatabase {
  transaction<T>(
    context: { readonly operatorId: string; readonly correlationId: string },
    operation: (query: TransactionQuery) => Promise<T>,
  ): Promise<T>;
}
export interface PlatformServiceOptions {
  readonly mode?: 'synthetic-platform-operations-v1';
  readonly verifyAuthorization: (request: Request) => Promise<VerifiedIdentity>;
  readonly database: PlatformTransactionDatabase;
  readonly now?: () => number;
}
class Refusal extends Error {
  constructor(readonly status: number) {
    super('Request unavailable');
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function record(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input))
  )
    throw new Refusal(502);
  const descriptors = Object.getOwnPropertyDescriptors(input);
  if (
    Reflect.ownKeys(input).length !== keys.length ||
    keys.some((k) => !descriptors[k] || !('value' in descriptors[k]!))
  )
    throw new Refusal(502);
  return Object.fromEntries(keys.map((k) => [k, descriptors[k]!.value]));
}
function uuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new Refusal(502);
  return value;
}
function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Refusal(502);
  return value;
}
async function value(
  q: TransactionQuery,
  sql: string,
  args: readonly unknown[] = [],
): Promise<unknown> {
  const result = await q.query(sql, args);
  if (!Array.isArray(result.rows) || result.rows.length !== 1) throw new Refusal(502);
  return record(result.rows[0], ['value']).value;
}
function identity(input: VerifiedIdentity, now: number): { actorId: string; expiresAt: number } {
  const v = record(input, ['actorId', 'expiresAt']);
  if (
    typeof v.actorId !== 'string' ||
    !UUID.test(v.actorId) ||
    typeof v.expiresAt !== 'number' ||
    !Number.isSafeInteger(v.expiresAt) ||
    v.expiresAt <= now
  )
    throw new Refusal(401);
  return { actorId: v.actorId, expiresAt: v.expiresAt };
}
interface Lease {
  tenantId: string;
  grantId: string;
  operatorId: string;
  validUntil: number;
}
function lease(input: unknown, grant: string, operator: string, now: number): Lease {
  const v = record(input, ['tenantId', 'grantId', 'operatorId', 'validUntil']);
  const result = {
    tenantId: uuid(v.tenantId),
    grantId: uuid(v.grantId),
    operatorId: uuid(v.operatorId),
    validUntil: integer(v.validUntil),
  };
  if (result.grantId !== grant || result.operatorId !== operator) throw new Refusal(502);
  if (result.validUntil <= now) throw new Refusal(403);
  return result;
}
function summary(input: unknown, scope: Lease) {
  const v = record(input, ['tenantId', 'grantId', 'auditId', 'listingCount', 'pendingReviewCount']);
  const result = {
    tenantId: uuid(v.tenantId),
    grantId: uuid(v.grantId),
    auditId: uuid(v.auditId),
    listingCount: integer(v.listingCount),
    pendingReviewCount: integer(v.pendingReviewCount),
  };
  if (result.tenantId !== scope.tenantId || result.grantId !== scope.grantId)
    throw new Refusal(502);
  return result;
}
function directory(input: unknown, limit: number, after: string | null) {
  if (!Array.isArray(input) || input.length > limit) throw new Refusal(502);
  let previous = after;
  return input.map((item) => {
    const v = record(item, ['tenantId', 'slug', 'displayName', 'enabled']);
    const tenantId = uuid(v.tenantId);
    if (previous !== null && tenantId <= previous) throw new Refusal(502);
    previous = tenantId;
    if (
      typeof v.slug !== 'string' ||
      v.slug.length > 100 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v.slug) ||
      typeof v.displayName !== 'string' ||
      v.displayName !== v.displayName.trim() ||
      v.displayName.length < 1 ||
      v.displayName.length > 160 ||
      /[\u0000-\u001f\u007f<>]/.test(v.displayName) ||
      typeof v.enabled !== 'boolean'
    )
      throw new Refusal(502);
    return { tenantId, slug: v.slug, displayName: v.displayName, enabled: v.enabled };
  });
}
const response = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  });
/** Synthetic/default-off standalone operator boundary. Does not mount in the ordinary API. */
export function createPlatformOperationsService(
  options: PlatformServiceOptions,
): (request: Request) => Promise<Response> {
  if (options.mode && process.env.NODE_ENV === 'production')
    throw Error('Synthetic platform operations are unavailable in production.');
  const clock = options.now ?? Date.now;
  const time = () => {
    const n = clock();
    if (!Number.isSafeInteger(n) || n < 0) throw new Refusal(503);
    return n;
  };
  return async (request) => {
    if (
      options.mode !== 'synthetic-platform-operations-v1' ||
      process.env.NODE_ENV === 'production'
    )
      return response(404, { error: 'UNAVAILABLE' });
    try {
      const url = new URL(request.url),
        support = /^\/v1\/platform\/support\/([0-9a-f-]+)(\/authority)?$/.exec(url.pathname);
      const isDirectory = url.pathname === '/v1/platform/tenants';
      const isAuthority = !!support?.[2];
      if (!isDirectory && !support) return response(404, { error: 'UNAVAILABLE' });
      if (request.method !== 'GET')
        return response(405, { error: 'METHOD_NOT_ALLOWED' }, { allow: 'GET' });
      const headerNames: string[] = [];
      request.headers.forEach((_value, key) => headerNames.push(key));
      if (
        request.body !== null ||
        url.hash ||
        headerNames.some(
          (k) =>
            k.startsWith('x-actor') ||
            k.startsWith('x-tenant') ||
            k.startsWith('x-company') ||
            k === 'x-role' ||
            ['cookie', 'content-type', 'range', 'if-match', 'if-none-match'].includes(k),
        )
      )
        throw new Refusal(400);
      let limit = 25,
        after: string | null = null;
      if (isDirectory) {
        for (const key of url.searchParams.keys())
          if (!['limit', 'after'].includes(key) || url.searchParams.getAll(key).length !== 1)
            throw new Refusal(400);
        const raw = url.searchParams.get('limit');
        if (raw !== null) {
          if (!/^[1-9][0-9]{0,2}$/.test(raw) || Number(raw) > 100) throw new Refusal(400);
          limit = Number(raw);
        }
        after = url.searchParams.get('after');
        if (after !== null && !UUID.test(after)) throw new Refusal(400);
      } else if (url.search || !UUID.test(support![1]!)) throw new Refusal(400);
      const started = time();
      let principal: { actorId: string; expiresAt: number };
      try {
        principal = identity(await options.verifyAuthorization(request), time());
      } catch {
        throw new Refusal(401);
      }
      const context = { operatorId: principal.actorId, correlationId: randomUUID() };
      const grant = support?.[1];
      let originalLease: Lease | undefined;
      const data = await options.database.transaction(context, async (q) => {
        if (!grant)
          return directory(
            await value(q, 'SELECT app_platform.tenant_statuses($1,$2) AS value', [after, limit]),
            limit,
            after,
          );
        const raw = isAuthority
          ? null
          : await value(q, 'SELECT app_platform.support_summary($1) AS value', [grant]);
        originalLease = lease(
          await value(q, 'SELECT app_platform.support_authority($1) AS value', [grant]),
          grant,
          principal.actorId,
          time(),
        );
        return isAuthority ? null : summary(raw, originalLease);
      });
      // Revalidate after commit: a captured SQL result is not a continuing grant.
      let current: { actorId: string; expiresAt: number };
      try {
        current = identity(await options.verifyAuthorization(request), time());
      } catch {
        throw new Refusal(401);
      }
      if (current.actorId !== principal.actorId || current.expiresAt !== principal.expiresAt)
        throw new Refusal(401);
      await options.database.transaction(context, async (q) => {
        if (!grant) {
          if (
            uuid(await value(q, 'SELECT app_platform.operator_authority() AS value')) !==
            principal.actorId
          )
            throw new Refusal(403);
          return;
        }
        const fresh = lease(
          await value(q, 'SELECT app_platform.support_authority($1) AS value', [grant]),
          grant,
          principal.actorId,
          time(),
        );
        if (
          !originalLease ||
          fresh.tenantId !== originalLease.tenantId ||
          fresh.validUntil !== originalLease.validUntil
        )
          throw new Refusal(403);
      });
      const directoryValidUntil = Math.min(principal.expiresAt, started + 15000);
      const observationValidUntil = Math.min(
        directoryValidUntil,
        originalLease?.validUntil ?? directoryValidUntil,
      );
      const outgoing = response(
        200,
        isAuthority
          ? {
              policy: 'synthetic-platform-support-authority-v1',
              tenantId: originalLease!.tenantId,
              grantId: grant,
              validUntil: Math.min(principal.expiresAt, originalLease!.validUntil),
              checkedAt: started,
              observedUntil: observationValidUntil,
            }
          : {
              policy: grant
                ? 'synthetic-platform-support-v1'
                : 'synthetic-platform-directory-lease-v1',
              ...(grant
                ? {
                    summary: data,
                    validUntil: Math.min(principal.expiresAt, originalLease!.validUntil),
                  }
                : {
                    items: data,
                    limit,
                    after,
                    checkedAt: started,
                    validUntil: directoryValidUntil,
                  }),
            },
      );
      const finished = time();
      if (
        finished < started ||
        finished >= principal.expiresAt ||
        ((!grant || isAuthority) && finished >= observationValidUntil) ||
        (originalLease && finished >= originalLease.validUntil)
      )
        throw new Refusal(403);
      return bindPrivateResponseRelease(outgoing, async (enqueue) => {
        // This third transaction remains open through synchronous Node header/body enqueue.
        // Existing SQL authority functions hold SHARE locks on operator/tenant/grant/approver.
        await options.database.transaction(context, async (q) => {
          if (grant) {
            const fresh = lease(
              await value(q, 'SELECT app_platform.support_authority($1) AS value', [grant]),
              grant,
              principal.actorId,
              time(),
            );
            if (
              !originalLease ||
              fresh.tenantId !== originalLease.tenantId ||
              fresh.validUntil !== originalLease.validUntil
            )
              throw new Refusal(403);
          } else if (
            uuid(await value(q, 'SELECT app_platform.operator_authority() AS value')) !==
            principal.actorId
          )
            throw new Refusal(403);
          const finalIdentity = identity(await options.verifyAuthorization(request), time());
          const last = time();
          if (
            request.signal.aborted ||
            finalIdentity.actorId !== principal.actorId ||
            finalIdentity.expiresAt !== principal.expiresAt ||
            last < started ||
            last >= principal.expiresAt ||
            (grant ? last >= originalLease!.validUntil : last >= directoryValidUntil) ||
            (isAuthority && last >= observationValidUntil)
          )
            throw new Refusal(403);
          enqueue();
        });
      });
    } catch (error) {
      const code =
        error && typeof error === 'object'
          ? Object.getOwnPropertyDescriptor(error, 'code')?.value
          : undefined;
      const status =
        error instanceof Refusal
          ? error.status
          : code === '42501'
            ? 403
            : code === 'P0002'
              ? 404
              : 502;
      return response(status, {
        error:
          status === 401
            ? 'UNAUTHENTICATED'
            : status === 403
              ? 'ACCESS_DENIED'
              : status === 400
                ? 'INVALID_REQUEST'
                : status === 404
                  ? 'UNAVAILABLE'
                  : 'SERVICE_UNAVAILABLE',
      });
    }
  };
}
