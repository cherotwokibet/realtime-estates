import { validateCompanyOnboarding, validateOwnerInvitationDecision } from '@realtor/domain';
import { createCompanyOwnerOriginals } from './company-owner-originals.js';
import { createFirebaseCompanyOwnerClaim } from './company-owner-firebase-bootstrap.js';

/** One owner-pinned invitation. Recipient input is only its freshly verified bearer.
 * No route, provider setup or real delivery is installed by constructing this candidate.
 */
export function createCompanyOwnerRecipientEntry(options: {
  mode?: 'synthetic-owner-recipient-original-v1';
  request: unknown;
  invitationDecision?: unknown;
  encryptionKeyHex: string;
  identity: Parameters<typeof createFirebaseCompanyOwnerClaim>[0]['identity'];
  identityOptions?: Parameters<typeof createFirebaseCompanyOwnerClaim>[0]['identityOptions'];
  provisioningDatabase: Parameters<
    typeof createFirebaseCompanyOwnerClaim
  >[0]['provisioningDatabase'];
  companyDatabase: Parameters<typeof createFirebaseCompanyOwnerClaim>[0]['companyDatabase'];
}) {
  if (
    options.mode !== 'synthetic-owner-recipient-original-v1' ||
    process.env.NODE_ENV === 'production'
  )
    throw Error('Owner recipient entry disabled.');
  const request = validateCompanyOnboarding(options.request),
    decision =
      options.invitationDecision === undefined
        ? null
        : validateOwnerInvitationDecision(options.invitationDecision);
  if (decision && (decision.operationId !== request.operationId || decision.kind !== 'reissue'))
    throw Error('Pinned owner invitation required.');
  let closed = false;
  const claim = createFirebaseCompanyOwnerClaim({
    mode: 'synthetic-firebase-company-owner-v1',
    tenantId: request.tenantId,
    identity: options.identity,
    identityOptions: options.identityOptions,
    provisioningDatabase: options.provisioningDatabase,
    companyDatabase: options.companyDatabase,
    isAvailable: () => !closed,
  });
  const originals = createCompanyOwnerOriginals({
    mode: 'synthetic-company-owner-journal-v1',
    database: options.provisioningDatabase,
    encryptionKeyHex: options.encryptionKeyHex,
  });
  const check = () => {
    if (closed || process.env.NODE_ENV === 'production')
      throw Error('Owner recipient entry disabled.');
  };
  const recoverSecret = async () => {
    check();
    const original = decision
      ? await originals.recoverInvitationChange(request, decision)
      : await originals.recoverRegistration(request);
    try {
      check();
      if (!original.invitation) throw Error('Pinned owner invitation unavailable.');
      return original.invitation.takeSecretOnce();
    } finally {
      original.invitation?.destroy();
    }
  };
  return Object.freeze({
    async claim(bearer: string) {
      check();
      const receipt = await claim(
        request,
        decision?.decisionId ?? request.operationId,
        recoverSecret,
        bearer,
      );
      check();
      return receipt;
    },
    close() {
      closed = true;
      originals.close();
    },
  });
}
