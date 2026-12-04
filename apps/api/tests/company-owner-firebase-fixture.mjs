import { createCompanyOwnerOriginals } from '../dist/company-owner-originals.js';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SignJWT, jwtVerify } from 'jose';
import {
  createCompanyOnboardingController,
  prepareCompanyOnboarding,
} from '../dist/company-onboarding.js';
import { createCompanyNamespaceRoot } from '../dist/company-namespace.js';
import { onboardingFixture, onboarding } from './company-onboarding-fixture.mjs';
export const projectId = 'realtor-synthetic-owner',
  issuer = 'https://securetoken.google.com/' + projectId;
/** Owned signatures + injected SDK policy response. This is not Google cryptographic verification. */
export function ownedFirebaseSigner(email) {
  const key = randomBytes(32),
    calls = [];
  let revoked = false;
  return {
    calls,
    revoke() {
      revoked = true;
    },
    async token(uid = 'synthetic-non-uuid-owner', overrides = {}) {
      const now = Math.floor(Date.now() / 1000);
      return await new SignJWT({
        iss: issuer,
        aud: projectId,
        sub: uid,
        email,
        email_verified: true,
        iat: now - 2,
        exp: now + 600,
        auth_time: now - 2,
        firebase: { sign_in_provider: 'password' },
        ...overrides,
      })
        .setProtectedHeader({ alg: 'HS256' })
        .sign(key);
    },
    identityOptions: {
      verifier: {
        async verifyIdToken(token, checkRevoked) {
          calls.push({ checkRevoked });
          assert.equal(checkRevoked, true);
          if (revoked) throw Error('Synthetic revoked SDK response');
          const { payload } = await jwtVerify(token, key, {
            issuer,
            audience: projectId,
            algorithms: ['HS256'],
          });
          return { ...payload, uid: payload.sub };
        },
      },
    },
  };
}
export async function firebaseOwnerFixture({ ready = true, companyNumber = 9, journalKey } = {}) {
  const f = await onboardingFixture(),
    parent = await realpath(await mkdtemp(path.join(tmpdir(), 'realtor-firebase-owner-test-')));
  try {
    for (const name of [
      'browser-identity-state.sql',
      'firebase-actor-bindings.sql',
      'company-owner-invitations.sql',
      'company-owner-firebase-bootstrap.sql',
    ])
      await f.db.exec(
        await readFile(new URL('../../../database/proposals/' + name, import.meta.url), 'utf8'),
      );
    const provisioningDatabase = { transaction: (fn) => f.asProvision(fn) };
    if (journalKey)
      await f.db.exec(
        await readFile(
          new URL('../../../database/proposals/company-owner-originals.sql', import.meta.url),
          'utf8',
        ),
      );
    const request = onboarding(companyNumber);
    const journal = journalKey
      ? createCompanyOwnerOriginals({
          mode: 'synthetic-company-owner-journal-v1',
          database: provisioningDatabase,
          encryptionKeyHex: journalKey,
        })
      : null;
    let original;
    try {
      original = journal ? await journal.registration(request) : prepareCompanyOnboarding(request);
    } finally {
      journal?.close();
    }
    const secret = original.invitation.takeSecretOnce();
    const owned = await createCompanyNamespaceRoot(parent);
    const flow = createCompanyOnboardingController({
      mode: 'synthetic-company-onboarding-v1',
      database: provisioningDatabase,
      issuer,
      namespace: owned.namespace,
      lookupTxt: async () => [
        `realtor-platform-verification=${request.tenantId}:${request.operationId}:${original.challenge}`,
      ],
    });
    await flow.register(original);
    if (ready) {
      await flow.prepareNamespace(request);
      await flow.verifyHostname(request);
    }
    const companyDatabase = {
      transaction: (context, fn) => f.asActor(context.tenantId, context.actorId, fn),
    };
    return {
      ...f,
      parent,
      namespaceRootDirectory: owned.rootDirectory,
      request,
      secret,
      original,
      flow,
      provisioningDatabase,
      companyDatabase,
      async close() {
        await f.db.close();
        const resolved = await realpath(parent);
        assert.equal(path.dirname(resolved), await realpath(tmpdir()));
        assert.ok(path.basename(resolved).startsWith('realtor-firebase-owner-test-'));
        await rm(resolved, { recursive: true, force: false });
      },
    };
  } catch (error) {
    await f.db.close();
    const resolved = await realpath(parent);
    assert.equal(path.dirname(resolved), await realpath(tmpdir()));
    assert.ok(path.basename(resolved).startsWith('realtor-firebase-owner-test-'));
    await rm(resolved, { recursive: true, force: false });
    throw error;
  }
}
