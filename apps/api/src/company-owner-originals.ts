import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  validateCompanyOnboarding,
  validateOwnerInvitationDecision,
  supportFields,
  parseCompanySettingsJson,
  type CompanyOnboarding,
  type OwnerInvitationDecision,
} from '@realtor/domain';
import type { ProvisioningDatabase } from './provisioning-database.js';
import { prepareCompanyOnboarding, type CompanyOnboardingOriginal } from './company-onboarding.js';
import {
  prepareOwnerInvitationChange,
  type OwnerInvitationChangeOriginal,
} from './company-owner-invitations.js';
import {
  hashStaffInvitationSecret,
  type StaffInvitationSecret,
} from './staff-invitation-secret.js';
const fail = (): never => {
  throw Error('Owner original journal unavailable.');
};
function restoredSecret(value: unknown): StaffInvitationSecret {
  const digest = hashStaffInvitationSecret(value);
  let bytes: Buffer | null = Buffer.from(value as string, 'base64url');
  const destroy = () => {
    bytes?.fill(0);
    bytes = null;
  };
  const handle = Object.create(null) as StaffInvitationSecret;
  Object.defineProperties(handle, {
    policy: { value: 'staff-invitation-secret-v1', enumerable: true },
    digest: { value: digest, enumerable: true },
    takeSecretOnce: {
      value: () => {
        if (bytes === null) return fail();
        try {
          return bytes.toString('base64url');
        } finally {
          destroy();
        }
      },
    },
    destroy: { value: destroy },
  });
  return Object.freeze(handle);
}
/** Dedicated owner profile and externally supplied key. Persist one encrypted original before dispatch. */
export function createCompanyOwnerOriginals(options: {
  mode?: 'synthetic-company-owner-journal-v1';
  database: ProvisioningDatabase;
  encryptionKeyHex: string;
}) {
  if (
    options.mode !== 'synthetic-company-owner-journal-v1' ||
    process.env.NODE_ENV === 'production' ||
    !/^[a-f0-9]{64}$/.test(options.encryptionKeyHex)
  )
    return fail();
  const key = Buffer.from(options.encryptionKeyHex, 'hex'),
    keyId = createHash('sha256').update(key).digest('hex');
  let closed = false;
  const check = () => {
    if (closed || process.env.NODE_ENV === 'production') return fail();
  };
  const scope = (
    kind: 'registration' | 'invitation-change',
    request: CompanyOnboarding,
    decision?: OwnerInvitationDecision,
  ) => {
    const entryId = decision?.decisionId ?? request.operationId;
    const plain = JSON.stringify(decision ? { request, decision } : { request });
    const hash = createHash('sha256').update(plain).digest('hex');
    const args = [request.tenantId, entryId, kind, hash, keyId];
    return {
      kind,
      request,
      decision,
      args,
      aad: Buffer.from('company-owner-original-v1|' + args.join('|')),
    };
  };
  type Scope = ReturnType<typeof scope>;
  const query = async (s: Scope, reserve?: string) => {
    check();
    const result = await options.database.transaction((q) =>
      reserve === undefined
        ? q.query(
            'SELECT app_provision.read_company_owner_original($1,$2,$3,$4,$5) AS value',
            s.args,
          )
        : q.query(
            'SELECT app_provision.reserve_company_owner_original($1,$2,$3,$4,$5,$6) AS value',
            [...s.args, reserve],
          ),
    );
    check();
    if (result.rows.length !== 1) return fail();
    return result.rows[0]!.value;
  };
  const seal = (s: Scope, payload: unknown) => {
    check();
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(s.aad);
    const plain = Buffer.from(JSON.stringify(payload), 'utf8');
    try {
      if (plain.length > 64 * 1024) return fail();
      const bytes = Buffer.concat([cipher.update(plain), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64url');
    } finally {
      plain.fill(0);
    }
  };
  const open = (s: Scope, sealed: unknown) => {
    check();
    if (
      typeof sealed !== 'string' ||
      sealed.length < 40 ||
      sealed.length > 131072 ||
      !/^[A-Za-z0-9_-]+$/.test(sealed)
    )
      return fail();
    const bytes = Buffer.from(sealed, 'base64url');
    if (bytes.toString('base64url') !== sealed || bytes.length < 29) return fail();
    let plain: Buffer | undefined;
    try {
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAAD(s.aad);
      cipher.setAuthTag(bytes.subarray(12, 28));
      plain = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]);
      if (plain.length > 64 * 1024) return fail();
      const value = parseCompanySettingsJson(
        new TextDecoder('utf-8', { fatal: true }).decode(plain),
      );
      const v = supportFields(
        value,
        s.kind === 'registration'
          ? ['policy', 'request', 'challenge', 'secret']
          : ['policy', 'request', 'decision', 'secret'],
      );
      const request = validateCompanyOnboarding(v.request);
      if (JSON.stringify(request) !== JSON.stringify(s.request)) return fail();
      if (s.kind === 'registration') {
        if (
          v.policy !== 'company-owner-registration-original-v1' ||
          typeof v.challenge !== 'string' ||
          !/^[A-Za-z0-9_-]{43}$/.test(v.challenge)
        )
          return fail();
        return Object.freeze({
          request,
          challenge: v.challenge,
          invitation: restoredSecret(v.secret),
        }) as CompanyOnboardingOriginal;
      }
      const decision = validateOwnerInvitationDecision(v.decision);
      if (
        v.policy !== 'company-owner-change-original-v1' ||
        JSON.stringify(decision) !== JSON.stringify(s.decision)
      )
        return fail();
      if (decision.kind === 'revoke' && v.secret !== null) return fail();
      return Object.freeze({
        decision,
        invitation: decision.kind === 'reissue' ? restoredSecret(v.secret) : null,
      }) as OwnerInvitationChangeOriginal;
    } catch {
      return fail();
    } finally {
      plain?.fill(0);
      bytes.fill(0);
    }
  };
  return Object.freeze({
    /** Recipient recovery never creates/replaces an owner original. */
    async recoverRegistration(input: unknown): Promise<CompanyOnboardingOriginal> {
      const request = validateCompanyOnboarding(input),
        s = scope('registration', request);
      const existing = await query(s);
      if (existing === null) return fail();
      return open(s, existing) as CompanyOnboardingOriginal;
    },
    async recoverInvitationChange(
      input: unknown,
      command: unknown,
    ): Promise<OwnerInvitationChangeOriginal> {
      const request = validateCompanyOnboarding(input),
        decision = validateOwnerInvitationDecision(command);
      if (decision.operationId !== request.operationId) return fail();
      const s = scope('invitation-change', request, decision),
        existing = await query(s);
      if (existing === null) return fail();
      return open(s, existing) as OwnerInvitationChangeOriginal;
    },
    async registration(input: unknown): Promise<CompanyOnboardingOriginal> {
      const request = validateCompanyOnboarding(input),
        s = scope('registration', request);
      const existing = await query(s);
      if (existing !== null) return open(s, existing) as CompanyOnboardingOriginal;
      const original = prepareCompanyOnboarding(request);
      try {
        const secret = original.invitation.takeSecretOnce();
        const sealed = seal(s, {
          policy: 'company-owner-registration-original-v1',
          request,
          challenge: original.challenge,
          secret,
        });
        return open(s, await query(s, sealed)) as CompanyOnboardingOriginal;
      } finally {
        original.invitation.destroy();
      }
    },
    async invitationChange(
      input: unknown,
      command: unknown,
    ): Promise<OwnerInvitationChangeOriginal> {
      const request = validateCompanyOnboarding(input),
        decision = validateOwnerInvitationDecision(command);
      if (decision.operationId !== request.operationId) return fail();
      const s = scope('invitation-change', request, decision),
        existing = await query(s);
      if (existing !== null) return open(s, existing) as OwnerInvitationChangeOriginal;
      const original = prepareOwnerInvitationChange(decision);
      try {
        const secret = original.invitation?.takeSecretOnce() ?? null;
        const sealed = seal(s, {
          policy: 'company-owner-change-original-v1',
          request,
          decision,
          secret,
        });
        return open(s, await query(s, sealed)) as OwnerInvitationChangeOriginal;
      } finally {
        original.invitation?.destroy();
      }
    },
    close() {
      closed = true;
      key.fill(0);
    },
  });
}
