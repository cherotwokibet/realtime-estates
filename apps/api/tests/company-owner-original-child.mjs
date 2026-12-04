// Fresh owned test process; key and optional synthetic CI connection arrive only on stdin.
import { createCompanyOwnerOriginals } from '../dist/company-owner-originals.js';
import { hashStaffInvitationSecret } from '../dist/staff-invitation-secret.js';
import { RestrictedProvisioningDatabase } from '../dist/provisioning-database.js';
let pool, journal;
try {
  let input = '';
  for await (const bytes of process.stdin) {
    input += bytes;
    if (input.length > 200000) throw Error('Owned fixture too large.');
  }
  if (process.env.REALTOR_OWNER_JOURNAL_CHILD !== 'owned-synthetic-v1')
    throw Error('Owned test policy required.');
  const value = JSON.parse(input);
  let database;
  if (value.mode === 'owned-restricted-postgres') {
    if (
      process.env.GITHUB_ACTIONS !== 'true' ||
      process.env.REALTOR_POSTGRES_TEST_POLICY !== 'owned-disposable-ci-v1'
    )
      throw Error('Owned CI policy required.');
    const url = new URL(value.url);
    if (
      url.protocol !== 'postgresql:' ||
      url.hostname !== '127.0.0.1' ||
      url.username !== 'staging_ci_provisioner' ||
      url.pathname !== '/realtor_synthetic_ci'
    )
      throw Error('Owned CI connection required.');
    const { default: pg } = await import('pg');
    pool = new pg.Pool({
      connectionString: url.href,
      max: 1,
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
    });
    const restricted = new RestrictedProvisioningDatabase(pool);
    database = {
      transaction: (fn) =>
        restricted.transaction((q) =>
          fn({
            query: (sql, values) => {
              if (!sql.includes('read_company_owner_original'))
                throw Error('Fresh process must recover without reserving.');
              return q.query(sql, values);
            },
          }),
        ),
    };
  } else {
    database = {
      transaction: async (fn) =>
        fn({
          query: async (sql) => {
            if (!sql.includes('read_company_owner_original'))
              throw Error('Fresh process must recover without reserving.');
            return { rows: [{ value: value.sealed }] };
          },
        }),
    };
  }
  journal = createCompanyOwnerOriginals({
    mode: 'synthetic-company-owner-journal-v1',
    encryptionKeyHex: value.key,
    database,
  });
  const original = await journal.registration(value.request),
    secret = original.invitation.takeSecretOnce();
  console.log(
    JSON.stringify({
      policy: 'owner-original-child-proof-v1',
      digest: hashStaffInvitationSecret(secret),
      challenge: original.challenge,
      operationId: original.request.operationId,
    }),
  );
} catch {
  console.error('Owned original recovery failed.');
  process.exitCode = 1;
} finally {
  journal?.close();
  await pool?.end();
}
