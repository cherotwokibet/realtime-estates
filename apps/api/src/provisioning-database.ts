import type { DatabasePool, TransactionQuery } from './database.js';

export interface ProvisioningDatabase {
  transaction<T>(operation: (query: TransactionQuery) => Promise<T>): Promise<T>;
}
export async function assertSafeProvisioningConnection(client: TransactionQuery) {
  const { rows } =
    await client.query(`SELECT current_user AS "currentUser",session_user AS "sessionUser",r.rolcanlogin AS "canLogin",
 r.rolsuper OR r.rolbypassrls OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication AS "administrative",
 pg_has_role(session_user,'provisioner_runtime','MEMBER') AS "runtimeMember",
 EXISTS(SELECT 1 FROM pg_roles m WHERE m.rolname NOT IN(session_user,'provisioner_runtime') AND pg_has_role(session_user,m.oid,'MEMBER')) AS "otherRoles",
 EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN('app_private','app_api','platform_private','app_platform','identity','app_provision') AND (pg_has_role(session_user,n.nspowner,'MEMBER') OR has_schema_privilege(session_user,n.oid,'CREATE') OR has_schema_privilege('provisioner_runtime',n.oid,'CREATE') OR pg_has_role('provisioner_runtime',n.nspowner,'MEMBER'))) AS "ownsSchema",
 EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN('app_private','app_api','platform_private','app_platform','identity') AND (has_schema_privilege(session_user,n.oid,'USAGE') OR has_schema_privilege('provisioner_runtime',n.oid,'USAGE'))) AS "otherUsage",
 EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('app_private','app_api','platform_private','app_platform','identity') AND (has_table_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('provisioner_runtime',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))) AS "rawAccess",
 EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='app_provision' AND has_schema_privilege('provisioner_runtime',n.oid,'USAGE')) AS "provisionUsage",
 (SELECT rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication FROM pg_roles WHERE rolname='provisioner_runtime') AS "unsafeRuntime"
 FROM pg_roles r WHERE r.rolname=session_user`);
  const row = rows[0];
  if (
    rows.length !== 1 ||
    !row ||
    typeof row.currentUser !== 'string' ||
    row.currentUser !== row.sessionUser ||
    ['administrative', 'otherRoles', 'ownsSchema', 'otherUsage', 'rawAccess', 'unsafeRuntime'].some(
      (k) => row[k] !== false,
    ) ||
    ['canLogin', 'runtimeMember', 'provisionUsage'].some((k) => row[k] !== true)
  )
    throw Error('Dedicated provisioning database required.');
}
/** Explicit, non-production owner-controlled adapter. Never uses an operator/company context. */
export class RestrictedProvisioningDatabase implements ProvisioningDatabase {
  constructor(private readonly pool: DatabasePool) {
    if (process.env.NODE_ENV === 'production') throw Error('Provisioning candidate disabled.');
  }
  async transaction<T>(operation: (query: TransactionQuery) => Promise<T>): Promise<T> {
    if (process.env.NODE_ENV === 'production') throw Error('Provisioning candidate disabled.');
    const client = await this.pool.connect();
    let begun = false,
      destroy = false,
      active = false;
    try {
      await assertSafeProvisioningConnection(client);
      await client.query('BEGIN');
      begun = true;
      await client.query('SET LOCAL ROLE provisioner_runtime');
      await client.query(
        "SELECT set_config('realtor.tenant_id','',true),set_config('realtor.actor_id','',true),set_config('realtor.platform_actor_id','',true),set_config('realtor.correlation_id','',true)",
      );
      active = true;
      const scoped: TransactionQuery = {
        query: (sql, values) => {
          if (!active) return Promise.reject(Error('Provisioning transaction released.'));
          return client.query(sql, values);
        },
      };
      const result = await operation(scoped);
      active = false;
      await client.query('COMMIT');
      begun = false;
      return result;
    } catch (error) {
      active = false;
      if (begun) {
        try {
          await client.query('ROLLBACK');
        } catch {
          destroy = true;
        }
      } else destroy = true;
      throw error;
    } finally {
      active = false;
      client.release(destroy);
    }
  }
}
