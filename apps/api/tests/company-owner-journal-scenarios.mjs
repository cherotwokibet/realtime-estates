import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createDurableCompanyOnboarding } from '../dist/durable-company-onboarding.js';
import { createCompanyNamespaceRoot, openCompanyNamespaceRoot } from '../dist/company-namespace.js';
import { onboarding, id } from './company-onboarding-fixture.mjs';
/** Actual supplied provisioning adapter + owned filesystem + injected DNS; no account enrollment. */
export async function verifyDurableCompanyOwnerFlow({
  provisioningDatabase,
  parent,
  companyNumber = 5,
}) {
  const request = onboarding(companyNumber),
    key = randomBytes(32).toString('hex'),
    owned = await createCompanyNamespaceRoot(parent),
    trace = [];
  let loseRegistration = true,
    loseDecision = true,
    txt = [];
  const database = {
    transaction: async (fn) => {
      let registration = false,
        decision = false;
      const result = await provisioningDatabase.transaction((q) =>
        fn({
          query: async (sql, values) => {
            trace.push(sql);
            if (sql.includes('app_provision.register_company(')) registration = true;
            if (sql.includes('app_provision.change_company_owner_invitation(')) decision = true;
            return q.query(sql, values);
          },
        }),
      );
      if (registration && loseRegistration) {
        loseRegistration = false;
        throw Error('Synthetic lost registration reply');
      }
      if (decision && loseDecision) {
        loseDecision = false;
        throw Error('Synthetic lost decision reply');
      }
      return result;
    },
  };
  const options = {
    mode: 'synthetic-durable-company-onboarding-v1',
    database,
    encryptionKeyHex: key,
    issuer: 'https://synthetic-onboarding.example.invalid',
    namespace: owned.namespace,
    lookupTxt: async () => txt,
  };
  let flow = createDurableCompanyOnboarding(options);
  try {
    await assert.rejects(flow.register(request));
    const committed = await flow.read(request),
      expiry = committed.invitationExpiresAt;
    assert.ok(
      trace.findIndex((sql) => sql.includes('reserve_company_owner_original')) <
        trace.findIndex((sql) => sql.includes('app_provision.register_company(')),
    );
    flow.close();
    flow = createDurableCompanyOnboarding({
      ...options,
      namespace: await openCompanyNamespaceRoot(owned.rootDirectory, owned.rootId),
    });
    const replay = await flow.register(request);
    assert.equal(replay.invitationExpiresAt, expiry);
    assert.equal(replay.challenge, committed.challenge);
    assert.equal((await flow.prepareNamespace(request)).storageRootId, owned.rootId);
    await assert.rejects(flow.verifyHostname(request));
    txt = [
      `realtor-platform-verification=${request.tenantId}:${request.operationId}:${replay.challenge}`,
    ];
    await flow.verifyHostname(request);
    const command = {
      policy: 'company-owner-invitation-change-v1',
      operationId: request.operationId,
      decisionId: id(514200 + companyNumber),
      expectedHeadId: request.operationId,
      kind: 'reissue',
    };
    await assert.rejects(flow.changeInvitation(request, command));
    const state = await flow.readInvitation(request);
    flow.close();
    flow = createDurableCompanyOnboarding(options);
    const recovered = await flow.changeInvitation(request, command);
    assert.equal(recovered.expiresAt, state.expiresAt);
    assert.equal((await flow.readInvitation(request)).invitationId, command.decisionId);
    await flow.changeInvitation(request, {
      ...command,
      decisionId: id(514300 + companyNumber),
      expectedHeadId: command.decisionId,
      kind: 'revoke',
    });
    assert.equal((await flow.readInvitation(request)).invitationId, null);
    assert.equal((await flow.read(request)).invitationExpiresAt, expiry);
    assert.equal(
      /"(?:secret|digest|sealed|encryptionKey)"/.test(JSON.stringify([replay, recovered, state])),
      false,
    );
    flow.close();
    const before = trace.length;
    await assert.rejects(flow.read(request));
    assert.equal(trace.length, before);
    let entered, release;
    const started = new Promise((resolve) => (entered = resolve)),
      gate = new Promise((resolve) => (release = resolve));
    const held = createDurableCompanyOnboarding({
      ...options,
      database: {
        transaction: async (fn) => {
          const result = await provisioningDatabase.transaction(fn);
          entered();
          await gate;
          return result;
        },
      },
    });
    const pending = held.read(request);
    await started;
    held.close();
    release();
    await assert.rejects(pending, /candidate disabled/);
    return {
      tenantId: request.tenantId,
      operationId: request.operationId,
      rootId: owned.rootId,
      registrationExpiry: expiry,
      replacementExpiry: state.expiresAt,
      originalRecovery: true,
      revoked: true,
    };
  } finally {
    flow.close();
  }
}
