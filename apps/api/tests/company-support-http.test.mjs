import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  fixture,
  asActor,
  T,
  OTHER,
  ADMIN,
  AGENT,
} from '../../../database/tests/public-media-fixtures.mjs';
import { verifyCompanySupportHttp } from '../../../database/test-helpers/company-support-http-cases.mjs';
const operator = '00000000-0000-4000-8000-000000000080',
  grant = '00000000-0000-4000-8000-000000004950';
test('signed company consent and operator HTTP recover the stable original, audit reads and never renew revoked approval', async () => {
  const db = await fixture();
  let tail = Promise.resolve();
  const serial = (fn) => {
    const r = tail.then(fn);
    tail = r.catch(() => {});
    return r;
  };
  try {
    await db.exec(
      await readFile(
        new URL('../../../database/proposals/platform-operations.sql', import.meta.url),
        'utf8',
      ),
    );
    await db.query('INSERT INTO platform_private.operators(user_id) VALUES($1)', [operator]);
    await verifyCompanySupportHttp({
      tenant: T,
      otherTenant: OTHER,
      admin: ADMIN,
      agent: AGENT,
      operator,
      grant,
      companyDatabase: {
        transaction: (c, fn) => serial(() => asActor(db, c.tenantId, c.actorId, () => fn(db))),
      },
      operatorDatabase: {
        transaction: (c, fn) =>
          serial(async () => {
            await db.exec('BEGIN;SET LOCAL ROLE platform_runtime');
            try {
              await db.query(
                "SELECT set_config('realtor.platform_actor_id',$1,true),set_config('realtor.tenant_id','',true),set_config('realtor.actor_id','',true)",
                [c.operatorId],
              );
              const v = await fn(db);
              await db.exec('COMMIT');
              return v;
            } catch (e) {
              await db.exec('ROLLBACK');
              throw e;
            }
          }),
      },
    });
  } finally {
    await db.close();
  }
});
