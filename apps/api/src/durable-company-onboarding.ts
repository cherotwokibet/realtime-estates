import { validateCompanyOnboarding } from '@realtor/domain';
import { createCompanyOwnerOriginals } from './company-owner-originals.js';
import {
  createCompanyOnboardingController,
  type EmptyCompanyNamespace,
} from './company-onboarding.js';
import { createOwnerInvitationController } from './company-owner-invitations.js';
import type { ProvisioningDatabase } from './provisioning-database.js';
/** Owner-controlled candidate. Only non-secret receipts leave this orchestration boundary. */
export function createDurableCompanyOnboarding(options: {
  mode?: 'synthetic-durable-company-onboarding-v1';
  database: ProvisioningDatabase;
  encryptionKeyHex: string;
  issuer: string;
  namespace: EmptyCompanyNamespace;
  lookupTxt?: (name: string) => Promise<readonly string[]>;
  allowLoopbackHttpForTests?: boolean;
}) {
  if (
    options.mode !== 'synthetic-durable-company-onboarding-v1' ||
    process.env.NODE_ENV === 'production'
  )
    throw Error('Durable onboarding candidate disabled.');
  const controller = createCompanyOnboardingController({
    mode: 'synthetic-company-onboarding-v1',
    database: options.database,
    issuer: options.issuer,
    namespace: options.namespace,
    lookupTxt: options.lookupTxt,
    allowLoopbackHttpForTests: options.allowLoopbackHttpForTests,
  });
  const originals = createCompanyOwnerOriginals({
    mode: 'synthetic-company-owner-journal-v1',
    database: options.database,
    encryptionKeyHex: options.encryptionKeyHex,
  });
  let closed = false;
  const check = () => {
    if (closed || process.env.NODE_ENV === 'production')
      throw Error('Durable onboarding candidate disabled.');
  };
  const run = async <T>(operation: () => Promise<T>) => {
    check();
    const result = await operation();
    check();
    return result;
  };
  const invitations = (request: unknown) =>
    createOwnerInvitationController({
      mode: 'synthetic-company-owner-invitations-v1',
      request,
      database: options.database,
    });
  return Object.freeze({
    register: (input: unknown) =>
      run(async () => {
        const request = validateCompanyOnboarding(input),
          original = await originals.registration(request);
        try {
          check();
          return await controller.register(original);
        } finally {
          original.invitation.destroy();
        }
      }),
    read: (input: unknown) => run(() => controller.read(input)),
    prepareNamespace: (input: unknown) => run(() => controller.prepareNamespace(input)),
    verifyHostname: (input: unknown) => run(() => controller.verifyHostname(input)),
    readInvitation: (input: unknown) => run(() => invitations(input).read()),
    changeInvitation: (input: unknown, command: unknown) =>
      run(async () => {
        const request = validateCompanyOnboarding(input),
          current = invitations(request);
        await current.read();
        check();
        const original = await originals.invitationChange(request, command);
        try {
          check();
          return await current.change(original);
        } finally {
          original.invitation?.destroy();
        }
      }),
    close() {
      closed = true;
      originals.close();
    },
  });
}
