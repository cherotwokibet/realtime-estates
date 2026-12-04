// Explicit local synthetic automation. Credentials and encryption key arrive on stdin only.
import { Pool } from 'pg';
import { parseCompanySettingsJson, supportFields, PLATFORM_SUPPORT_UUID } from '@realtor/domain';
import {
  validateCompanyOwnerCommand,
  runCompanyOwnerCommand,
} from '../apps/api/dist/company-owner-automation.js';
import { RestrictedProvisioningDatabase } from '../apps/api/dist/provisioning-database.js';
import { openCompanyNamespaceRoot } from '../apps/api/dist/company-namespace.js';
import path from 'node:path';

let pool;
try {
  if (process.argv.length !== 2 || process.env.NODE_ENV === 'production' || process.stdin.isTTY)
    throw Error('Explicit stdin required.');
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 131072) throw Error('Input too large.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  let value;
  try {
    value = supportFields(
      parseCompanySettingsJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      [
        'policy',
        'databaseUrl',
        'encryptionKeyHex',
        'issuer',
        'namespaceDirectory',
        'namespaceRootId',
        'command',
      ],
    );
  } finally {
    bytes.fill(0);
    for (const chunk of chunks) chunk.fill(0);
  }
  if (
    value.policy !== 'synthetic-company-owner-entry-v1' ||
    typeof value.databaseUrl !== 'string' ||
    typeof value.encryptionKeyHex !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.encryptionKeyHex) ||
    typeof value.issuer !== 'string' ||
    typeof value.namespaceDirectory !== 'string' ||
    !path.isAbsolute(value.namespaceDirectory) ||
    typeof value.namespaceRootId !== 'string' ||
    !PLATFORM_SUPPORT_UUID.test(value.namespaceRootId)
  )
    throw Error('Synthetic owner entry required.');
  const command = validateCompanyOwnerCommand(value.command);
  const url = new URL(value.databaseUrl),
    issuer = new URL(value.issuer);
  if (
    url.protocol !== 'postgresql:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    !url.username ||
    !url.password ||
    url.search ||
    url.hash ||
    !['/realtor_synthetic_ci', '/realtor_synthetic_owner'].includes(url.pathname) ||
    issuer.protocol !== 'https:' ||
    !issuer.hostname.endsWith('.invalid') ||
    issuer.username ||
    issuer.password ||
    issuer.search ||
    issuer.hash ||
    issuer.href.replace(/\/$/, '') !== value.issuer
  )
    throw Error('Owned local synthetic resources required.');
  const namespace = await openCompanyNamespaceRoot(value.namespaceDirectory, value.namespaceRootId);
  pool = new Pool({
    connectionString: url.href,
    max: 1,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  const receipt = await runCompanyOwnerCommand(command, {
    mode: 'synthetic-durable-company-onboarding-v1',
    database: new RestrictedProvisioningDatabase(pool),
    encryptionKeyHex: value.encryptionKeyHex,
    issuer: value.issuer,
    namespace,
  });
  process.stdout.write(
    JSON.stringify({
      policy: 'synthetic-company-owner-output-v1',
      action: command.action,
      receipt,
    }) + '\n',
  );
} catch {
  // Never echo request bodies, database exceptions, connection strings or keys.
  process.stderr.write('Synthetic company owner command failed. No secret output was produced.\n');
  process.exitCode = 1;
} finally {
  await pool?.end();
}
