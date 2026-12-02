import { randomUUID } from 'node:crypto';
import {
  parsePlatformSupportJson,
  PLATFORM_SUPPORT_UUID,
  validateSupportApproval,
  validateSupportState,
  supportFields,
  validateSupportSession,
  validateSupportAuditPage,
} from '@realtor/domain';
import type { VerifiedIdentity } from './auth.js';
import type { TransactionDatabase } from './database.js';

class Refusal extends Error {
  constructor(readonly status: number) {
    super('Support request unavailable.');
  }
}
const reply = (status: number, body: unknown, allow?: string) =>
  Response.json(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(allow ? { allow } : {}),
    },
  });
/** Explicit synthetic candidate. Company and identity are server bound, never selected by JSON/JWT role claims. */
export function createCompanySupportService(options: {
  mode?: 'synthetic-platform-operations-v1';
  tenantId: string;
  database: TransactionDatabase;
  verifyAuthorization: (r: Request) => Promise<VerifiedIdentity>;
  now?: () => number;
}) {
  if (!PLATFORM_SUPPORT_UUID.test(options.tenantId))
    throw Error('Canonical server company required.');
  if (options.mode && process.env.NODE_ENV === 'production')
    throw Error('Synthetic support unavailable in production.');
  const clock = options.now ?? Date.now;
  return async (request: Request): Promise<Response> => {
    if (
      options.mode !== 'synthetic-platform-operations-v1' ||
      process.env.NODE_ENV === 'production'
    )
      return reply(404, { error: 'UNAVAILABLE' });
    let writeStarted = false;
    try {
      const url = new URL(request.url),
        session = url.pathname === '/v1/company/support-session',
        match = /^\/v1\/company\/support\/([0-9a-f-]+)(\/revoke|\/audit(?:\/([0-9a-f-]+))?)?$/.exec(
          url.pathname,
        );
      if (!session && (!match || !PLATFORM_SUPPORT_UUID.test(match[1]!)))
        return reply(404, { error: 'UNAVAILABLE' });
      const revoke = match?.[2] === '/revoke',
        audit = match?.[2]?.startsWith('/audit') === true,
        cursor = match?.[3] ?? null;
      if (cursor !== null && !PLATFORM_SUPPORT_UUID.test(cursor))
        return reply(404, { error: 'UNAVAILABLE' });
      const allow = session || audit ? 'GET' : revoke ? 'POST' : 'GET, POST';
      if (
        !(session || audit ? ['GET'] : ['POST', ...(revoke ? [] : ['GET'])]).includes(
          request.method,
        )
      )
        return reply(405, { error: 'METHOD_NOT_ALLOWED' }, allow);
      let bad = false;
      request.headers.forEach((_v, k) => {
        if (
          k.startsWith('x-actor') ||
          k.startsWith('x-tenant') ||
          k.startsWith('x-company') ||
          [
            'x-role',
            'cookie',
            'range',
            'if-match',
            'if-none-match',
            'content-encoding',
            'idempotency-key',
          ].includes(k)
        )
          bad = true;
      });
      if (
        bad ||
        url.search ||
        url.hash ||
        (request.method === 'GET' && (request.body || request.headers.has('content-type')))
      )
        throw new Refusal(400);
      const started = clock();
      if (!Number.isSafeInteger(started) || started < 0) throw new Refusal(503);
      const verify = async () => {
        try {
          const p = supportFields(await options.verifyAuthorization(request), [
            'actorId',
            'expiresAt',
          ]);
          const checked = clock();
          if (
            !Number.isSafeInteger(checked) ||
            checked < started ||
            typeof p.actorId !== 'string' ||
            !PLATFORM_SUPPORT_UUID.test(p.actorId) ||
            typeof p.expiresAt !== 'number' ||
            !Number.isSafeInteger(p.expiresAt) ||
            p.expiresAt <= checked
          )
            throw Error();
          return { actorId: p.actorId, expiresAt: p.expiresAt };
        } catch {
          throw new Refusal(401);
        }
      };
      const principal = await verify();
      if (session) {
        const context = {
          tenantId: options.tenantId,
          actorId: principal.actorId,
          correlationId: randomUUID(),
        };
        const check = () =>
          options.database.transaction(context, async (q) => {
            const rows = await q.query(
              'SELECT app_api.platform_support_admin_authority() AS value',
            );
            if (rows.rows.length !== 1) throw new Refusal(502);
            const v = supportFields(rows.rows[0]!.value, ['tenantId', 'actorId']);
            if (v.tenantId !== context.tenantId || v.actorId !== context.actorId)
              throw new Refusal(502);
          });
        await check();
        const fresh = await verify();
        if (fresh.actorId !== principal.actorId || fresh.expiresAt !== principal.expiresAt)
          throw new Refusal(401);
        await check();
        const checkedAt = clock();
        return reply(
          200,
          validateSupportSession(
            {
              policy: 'synthetic-company-support-session-v1',
              tenantId: context.tenantId,
              actorId: context.actorId,
              checkedAt,
              expiresAt: Math.min(principal.expiresAt, checkedAt + 15000),
            },
            clock(),
          ),
        );
      }
      if (audit) {
        const context = {
            tenantId: options.tenantId,
            actorId: principal.actorId,
            correlationId: randomUUID(),
          },
          grant = match![1]!;
        const result = await options.database.transaction(context, async (q) => {
          const rows = await q.query('SELECT app_api.platform_support_audit_page($1,$2) AS value', [
            grant,
            cursor,
          ]);
          if (rows.rows.length !== 1) throw new Refusal(502);
          return rows.rows[0]!.value;
        });
        validateSupportAuditPage(result, options.tenantId, grant, cursor, clock());
        const fresh = await verify();
        if (fresh.actorId !== principal.actorId || fresh.expiresAt !== principal.expiresAt)
          throw new Refusal(401);
        await options.database.transaction(context, async (q) => {
          const rows = await q.query('SELECT app_api.platform_support_admin_authority() AS value');
          if (rows.rows.length !== 1) throw new Refusal(502);
          const a = supportFields(rows.rows[0]!.value, ['tenantId', 'actorId']);
          if (a.tenantId !== context.tenantId || a.actorId !== context.actorId)
            throw new Refusal(403);
        });
        const finished = clock();
        if (finished < started || finished >= principal.expiresAt || request.signal.aborted)
          throw new Refusal(401);
        validateSupportAuditPage(result, options.tenantId, grant, cursor, finished);
        return reply(200, result);
      }
      let command: ReturnType<typeof validateSupportApproval> | undefined;
      if (request.method === 'POST') {
        if (request.headers.get('content-type') !== 'application/json') throw new Refusal(400);
        const length = request.headers.get('content-length');
        if (length !== null && (!/^(0|[1-9][0-9]*)$/.test(length) || Number(length) > 4096))
          throw new Refusal(413);
        const reader = request.body?.getReader();
        if (!reader) throw new Refusal(400);
        const chunks: Uint8Array[] = [];
        let total = 0;
        try {
          for (;;) {
            const n = await reader.read();
            if (n.done) break;
            total += n.value.byteLength;
            if (total > 4096) throw new Refusal(413);
            chunks.push(n.value);
          }
        } finally {
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (length !== null && Number(length) !== total) throw new Refusal(400);
        const bytes = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          bytes.set(c, offset);
          offset += c.byteLength;
        }
        try {
          const parsed = parsePlatformSupportJson(
            new TextDecoder('utf-8', { fatal: true }).decode(bytes),
          );
          if (revoke) {
            if (
              !parsed ||
              typeof parsed !== 'object' ||
              Array.isArray(parsed) ||
              Object.keys(parsed).length !== 0
            )
              throw Error();
          } else command = validateSupportApproval(parsed);
        } catch {
          throw new Refusal(400);
        }
      }
      const beforeTransaction = await verify();
      if (
        beforeTransaction.actorId !== principal.actorId ||
        beforeTransaction.expiresAt !== principal.expiresAt
      )
        throw new Refusal(401);
      const context = {
          tenantId: options.tenantId,
          actorId: principal.actorId,
          correlationId: randomUUID(),
        },
        grant = match![1]!;
      const result = await options.database.transaction(context, async (q) => {
        if (request.method === 'POST') {
          writeStarted = true;
          if (revoke) await q.query('SELECT app_api.revoke_platform_support($1)', [grant]);
          else
            await q.query('SELECT app_api.approve_platform_support($1,$2,$3,$4)', [
              grant,
              command!.operatorId,
              command!.durationSeconds,
              command!.reason,
            ]);
        }
        const read = await q.query('SELECT app_api.platform_support_state($1) AS value', [grant]);
        if (read.rows.length !== 1) throw new Refusal(502);
        let data;
        try {
          data = validateSupportState(read.rows[0]!.value);
        } catch {
          throw new Refusal(502);
        }
        if (
          data.original.grantId !== grant ||
          data.original.tenantId !== options.tenantId ||
          (!revoke &&
            command &&
            (data.original.approverId !== principal.actorId ||
              JSON.stringify(data.original.request) !== JSON.stringify(command)))
        )
          throw new Refusal(502);
        return data;
      });
      const fresh = await verify();
      if (fresh.actorId !== principal.actorId || fresh.expiresAt !== principal.expiresAt)
        throw new Refusal(401);
      // Recheck company admin authority after commit without turning mutable status into a stable receipt.
      const current = await options.database.transaction(context, async (q) => {
        const read = await q.query('SELECT app_api.platform_support_state($1) AS value', [grant]);
        let state;
        try {
          if (read.rows.length !== 1) throw Error();
          state = validateSupportState(read.rows[0]!.value);
        } catch {
          throw new Refusal(502);
        }
        if (JSON.stringify(state.original) !== JSON.stringify(result.original))
          throw new Refusal(502);
        return state;
      });
      const outgoing = reply(200, { policy: 'synthetic-company-support-v1', state: current });
      const finished = clock();
      if (
        !Number.isSafeInteger(started) ||
        !Number.isSafeInteger(finished) ||
        finished < started ||
        finished >= principal.expiresAt
      )
        throw new Refusal(401);
      return outgoing;
    } catch (e) {
      const code =
        e && typeof e === 'object' ? Object.getOwnPropertyDescriptor(e, 'code')?.value : undefined;
      const status =
        e instanceof Refusal
          ? e.status
          : code === '42501'
            ? 403
            : code === 'P0002'
              ? 404
              : code === '23505'
                ? 409
                : code === '23514'
                  ? 400
                  : 502;
      return reply(status, {
        error:
          status === 401
            ? 'UNAUTHENTICATED'
            : status === 403
              ? 'ACCESS_DENIED'
              : status === 404
                ? 'UNAVAILABLE'
                : status === 409
                  ? 'ORIGINAL_CONFLICT'
                  : status === 400 || status === 413
                    ? 'INVALID_REQUEST'
                    : 'SERVICE_UNAVAILABLE',
        ...(writeStarted ? { outcome: 'READ_ORIGINAL_BEFORE_RETRY' } : {}),
      });
    }
  };
}
