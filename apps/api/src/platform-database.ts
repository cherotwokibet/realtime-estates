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
 EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('app_private','app_api','platform_private','app_platform','identity') AND pg_has_role(session_user,n.nspowner,'MEMBER')) AS "schemaOwner",
 EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('app_private','app_api','platform_private','app_platform','identity') AND has_schema_privilege(session_user,n.oid,'CREATE')) AS "canCreate",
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
    const client = await this.pool.connect();
    let begun = false,
      destroy = false;
    try {
      await assertSafePlatformRuntimeConnection(client);
      await client.query('BEGIN');
      begun = true;
      await client.query('SET LOCAL ROLE platform_runtime');
      await client.query(
        "SELECT set_config('realtor.platform_actor_id',$1,true),set_config('realtor.correlation_id',$2,true),set_config('realtor.tenant_id','',true),set_config('realtor.actor_id','',true)",
        [context.operatorId, context.correlationId],
      );
      const result = await operation(client);
      await client.query('COMMIT');
      begun = false;
      return result;
    } catch (error) {
      if (begun) {
        try {
          await client.query('ROLLBACK');
        } catch {
          destroy = true;
        }
      } else destroy = true;
      throw error;
    } finally {
      client.release(destroy);
    }
  }
}
