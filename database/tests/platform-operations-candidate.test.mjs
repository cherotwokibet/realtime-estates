import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { verifyPlatformOperationsCandidate } from '../test-helpers/platform-operations-cases.mjs';
test('separate platform operations candidate requires current company consent and audits every support read', async (t) => {
  const db = new PGlite();
  try {
    await verifyPlatformOperationsCandidate(t, db);
  } finally {
    await db.close();
  }
});
