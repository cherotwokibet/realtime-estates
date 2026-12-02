import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { mkdtemp, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onboarding, id } from './company-onboarding-fixture.mjs';
import {
  prepareCompanyOnboarding,
  createCompanyOnboardingController,
  createCompanyOwnerClaim,
} from '../dist/company-onboarding.js';
import { createCompanyNamespaceRoot, openCompanyNamespaceRoot } from '../dist/company-namespace.js';
import { createStaffInvitationRecipientVerifier } from '../dist/staff-invitation-recipient.js';
export async function verifyControlledCompanyOnboarding({
  provisioningDatabase,
  companyDatabase,
  parent,
}) {
  let server;
  try {
    const pair = await generateKeyPair('RS256'),
      jwks = JSON.stringify({
        keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'onboarding-test', alg: 'RS256' }],
      });
    server = createServer((req, res) => {
      res.writeHead(req.url === '/jwks' ? 200 : 404, { 'content-type': 'application/json' });
      res.end(req.url === '/jwks' ? jwks : '{}');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const issuer = 'http://127.0.0.1:' + server.address().port;
    const command = onboarding(),
      original = prepareCompanyOnboarding(command),
      owned = await createCompanyNamespaceRoot(parent);
    let lost = true,
      txt = [],
      lookups = 0;
    const database = {
      transaction: async (fn) => {
        const value = await provisioningDatabase.transaction(fn);
        if (lost) {
          lost = false;
          throw Error('Synthetic lost commit acknowledgement');
        }
        return value;
      },
    };
    const controller = createCompanyOnboardingController({
      mode: 'synthetic-company-onboarding-v1',
      allowLoopbackHttpForTests: true,
      issuer,
      database,
      namespace: owned.namespace,
      lookupTxt: async (host) => {
        assert.equal(host, '_realtor-platform.' + command.hostname);
        lookups++;
        return txt;
      },
    });
    await assert.rejects(controller.register(original));
    const recovered = await controller.read(command),
      expiry = recovered.invitationExpiresAt;
    assert.equal((await controller.register(original)).invitationExpiresAt, expiry);
    const replacement = prepareCompanyOnboarding(command);
    try {
      await assert.rejects(controller.register(replacement), (e) => e.code === '23505');
    } finally {
      replacement.invitation.destroy();
    }
    assert.equal((await controller.prepareNamespace(command)).storageReadyAt !== null, true);
    await assert.rejects(controller.verifyHostname(command));
    assert.equal((await controller.read(command)).hostnameVerifiedAt, null);
    txt = [
      `realtor-platform-verification=${command.tenantId}:${command.operationId}:${original.challenge}`,
    ];
    assert.equal((await controller.verifyHostname(command)).hostnameVerifiedAt !== null, true);
    assert.equal(lookups, 2);
    const verify = createStaffInvitationRecipientVerifier(
      {
        issuer,
        audience: 'synthetic-company-owner',
        jwksUrl: issuer + '/jwks',
        allowLoopbackHttpForTests: true,
      },
      'synthetic-verified-recipient-v1',
    );
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      iss: issuer,
      aud: 'synthetic-company-owner',
      sub: id(517001),
      iat: now - 1,
      exp: now + 120,
      email: command.ownerEmail,
      email_verified: true,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'onboarding-test' })
      .sign(pair.privateKey);
    const principal = await verify(token);
    const claim = createCompanyOwnerClaim({
      mode: 'synthetic-company-owner-claim-v1',
      tenantId: command.tenantId,
      issuer,
      database: companyDatabase,
    });
    const secret = original.invitation.takeSecretOnce();
    assert.throws(() => original.invitation.takeSecretOnce());
    await assert.rejects(claim(command, secret, { ...principal }));
    const receipt = await claim(command, secret, principal);
    assert.equal(receipt.ownerClaimedBy, principal.actorId);
    assert.equal(receipt.invitationExpiresAt, expiry);
    await writeFile(
      path.join(owned.rootDirectory, command.tenantId, 'owned-data.txt'),
      'Synthetic post-claim data',
      { flag: 'wx' },
    );
    const reopened = createCompanyOnboardingController({
      mode: 'synthetic-company-onboarding-v1',
      allowLoopbackHttpForTests: true,
      issuer,
      database,
      namespace: await openCompanyNamespaceRoot(owned.rootDirectory, owned.rootId),
      lookupTxt: async () => txt,
    });
    assert.equal((await reopened.prepareNamespace(command)).ownerClaimedBy, principal.actorId);
    assert.equal(
      await readFile(path.join(owned.rootDirectory, command.tenantId, 'owned-data.txt'), 'utf8'),
      'Synthetic post-claim data',
    );
    const otherRoot = await createCompanyNamespaceRoot(parent);
    const misconfigured = createCompanyOnboardingController({
      mode: 'synthetic-company-onboarding-v1',
      allowLoopbackHttpForTests: true,
      issuer,
      database,
      namespace: otherRoot.namespace,
      lookupTxt: async () => txt,
    });
    await assert.rejects(misconfigured.prepareNamespace(command));
    assert.equal((await reopened.read(command)).storageRootId, owned.rootId);
    return {
      tenantId: command.tenantId,
      actorId: principal.actorId,
      originalExpiry: expiry,
      namespaceReopened: true,
    };
  } finally {
    server?.closeAllConnections();
    if (server) await new Promise((resolve) => server.close(resolve));
  }
}
