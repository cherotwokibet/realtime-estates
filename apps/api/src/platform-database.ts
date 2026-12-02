import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { FirebaseSubject } from './firebase-identity.js';
import type { DatabasePool, TransactionQuery } from './database.js';
import type { PlatformTransactionDatabase } from './platform-service.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export class PlatformDatabaseSafetyError extends Error {
  readonly code = 'UNSAFE_PLATFORM_DATABASE_ROLE';
  constructor() {
    super('Platform operations require an isolated platform-only runtime login.');
    this.name = 'PlatformDatabaseSafetyError';
  }
}
/** Attest the actual session before installing any operator context. Never use a migration or ordinary API pool. */
export async function assertSafePlatformRuntimeConnection(client: TransactionQuery): Promise<void> {
  const result =
    await client.query(`SELECT current_user AS "currentUser",session_user AS "sessionUser",
 r.rolcanlogin AS "canLogin",r.rolsuper AS "superuser",r.rolbypassrls AS "bypassRls",r.rolinherit AS "inheritsRoles",
 r.rolcreatedb OR r.rolcreaterole OR r.rolreplication AS "canAdminister",
 pg_has_role(session_user,'realtor_owner','MEMBER') AS "ownerMember",
 pg_has_role(session_user,'platform_runtime','MEMBER') AS "runtimeMember",
 EXISTS(SELECT 1 FROM pg_roles member WHERE member.rolname NOT IN (session_user,'platform_runtime') AND pg_has_role(session_user,member.oid,'MEMBER')) AS "otherRoleMembership",
 EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('app_private','app_api','platform_private','app_platform','identity','app_provision') AND pg_has_role(session_user,n.nspowner,'MEMBER')) AS "schemaOwner",
 EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('app_private','app_api','platform_private','app_platform','identity','app_provision') AND has_schema_privilege(session_user,n.oid,'CREATE')) OR EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='app_provision' AND (has_schema_privilege(session_user,n.oid,'USAGE,CREATE') OR has_schema_privilege('platform_runtime',n.oid,'USAGE,CREATE'))) AS "canCreate",
 EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('app_private','platform_private','identity') AND c.relkind IN ('r','p') AND has_table_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')) AS "rawAccess",
 (SELECT rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication FROM pg_roles WHERE rolname='platform_runtime') AS "unsafeRuntime"
 FROM pg_roles r WHERE rolname=session_user`);
  const row = result.rows[0];
  if (
    result.rows.length !== 1 ||
    !row ||
    typeof row.currentUser !== 'string' ||
    row.currentUser !== row.sessionUser ||
    [
      'superuser',
      'bypassRls',
      'inheritsRoles',
      'canAdminister',
      'ownerMember',
      'otherRoleMembership',
      'schemaOwner',
      'canCreate',
      'rawAccess',
      'unsafeRuntime',
    ].some((k) => row[k] !== false) ||
    row.canLogin !== true ||
    row.runtimeMember !== true
  )
    throw new PlatformDatabaseSafetyError();
}
/** Dormant synthetic profile adapter; no provider pool, credential or production activation is created here. */
export class PlatformRuntimeDatabase implements PlatformTransactionDatabase {
  private readonly frames = new AsyncLocalStorage<{ client: TransactionQuery; active: boolean }>();
  constructor(private readonly pool: DatabasePool) {
    if (process.env.NODE_ENV === 'production') throw new PlatformDatabaseSafetyError();
  }
  async transaction<T>(
    context: { readonly operatorId: string; readonly correlationId: string },
    operation: (query: TransactionQuery) => Promise<T>,
  ): Promise<T> {
    if (
      process.env.NODE_ENV === 'production' ||
      !UUID.test(context.operatorId) ||
      !UUID.test(context.correlationId)
    )
      throw new PlatformDatabaseSafetyError();
    return this.run(context, operation);
  }
  /** Lookup only a verified provider tuple; never install a posted/claimed operator before resolution. */
  async resolveFirebaseOperator(subject: FirebaseSubject): Promise<string | null> {
    const project = subject.projectId,
      tenant = subject.authTenantId,
      uid = subject.uid;
    if (
      process.env.NODE_ENV === 'production' ||
      typeof project !== 'string' ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) ||
      (tenant !== null && (typeof tenant !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(tenant))) ||
      typeof uid !== 'string' ||
      uid.length < 1 ||
      uid.length > 128 ||
      /[\x00-\x20\x7f]/.test(uid)
    )
      throw new PlatformDatabaseSafetyError();
    const lookup = async (q: TransactionQuery): Promise<string | null> => {
      const { rows } = await q.query(
        'SELECT app_platform.resolve_firebase_operator($1,$2,$3) AS actor_id',
        [project, tenant, uid],
      );
      const actor = rows.length === 1 ? rows[0]?.actor_id : null;
      return typeof actor === 'string' && UUID.test(actor) ? actor : null;
    };
    const frame = this.frames.getStore();
    if (frame) {
      if (!frame.active) throw new PlatformDatabaseSafetyError();
      // Reuse this instance's attested transaction: no nested pool checkout, and binding
      // SHARE locks now remain held through the enclosing operator Node enqueue.
      return lookup(frame.client);
    }
    return this.run(null, lookup);
  }
  private async run<T>(
    context: { readonly operatorId: string; readonly correlationId: string } | null,
    operation: (query: TransactionQuery) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    const frame = { client, active: false };
    let begun = false,
      destroy = false;
    try {
      await assertSafePlatformRuntimeConnection(client);
      await client.query('BEGIN');
      begun = true;
      await client.query('SET LOCAL ROLE platform_runtime');
      await client.query(
        "SELECT set_config('realtor.platform_actor_id',$1,true),set_config('realtor.correlation_id',$2,true),set_config('realtor.tenant_id','',true),set_config('realtor.actor_id','',true)",
        [context?.operatorId ?? '', context?.correlationId ?? randomUUID()],
      );
      frame.active = true;
      const result = await this.frames.run(frame, () => operation(client));
      frame.active = false;
      await client.query('COMMIT');
      begun = false;
      return result;
    } catch (error) {
      frame.active = false;
      if (begun) {
        try {
          await client.query('ROLLBACK');
        } catch {
          destroy = true;
        }
      } else destroy = true;
      throw error;
    } finally {
      frame.active = false;
      client.release(destroy);
    }
  }
}
