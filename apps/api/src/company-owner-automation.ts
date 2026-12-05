import {
  supportFields,
  validateCompanyOnboarding,
  validateOwnerInvitationDecision,
  validateDeploymentBrandCore,
} from '@realtor/domain';
import { createDurableCompanyOnboarding } from './durable-company-onboarding.js';
import { validateCompanyOwnerIssuer } from './company-owner-issuer.js';
import { validateHostedApiConfig } from './hosted-api.js';
import { createCompanyRuntimePlan } from './company-runtime-plan.js';
import { openCompanyMediaRuntime } from './company-media-runtime.js';
import path from 'node:path';

/** Validate before opening a database or namespace. This entry is deliberately synthetic-only. */
export function validateCompanyOwnerCommand(input: unknown) {
  const hasDns = !!input && typeof input === 'object' && Object.hasOwn(input, 'dnsEvidence');
  const hasRuntime = !!input && typeof input === 'object' && Object.hasOwn(input, 'runtime');
  const value = supportFields(input, [
    'policy',
    'action',
    'request',
    'decision',
    ...(hasRuntime ? ['runtime'] : []),
    ...(hasDns ? ['dnsEvidence'] : []),
  ]);
  const actions = [
    'register',
    'read',
    'prepare-namespace',
    'verify-hostname',
    'verify-hostname-owned-rehearsal',
    'read-invitation',
    'change-invitation',
    'runtime-plan',
    'prepare-media',
  ];
  if (
    value.policy !== 'synthetic-company-owner-command-v1' ||
    !actions.includes(value.action as string)
  )
    throw Error('Explicit synthetic owner command required.');
  const request = validateCompanyOnboarding(value.request);
  if (!request.hostname.endsWith('.invalid') || !request.ownerEmail.endsWith('.invalid'))
    throw Error('Synthetic company and recipient required.');
  const decision =
    value.action === 'change-invitation' ? validateOwnerInvitationDecision(value.decision) : null;
  if (decision ? decision.operationId !== request.operationId : value.decision !== null)
    throw Error('Owner command scope mismatch.');
  if (hasRuntime !== (value.action === 'runtime-plan'))
    throw Error('Explicit runtime settings required.');
  if (hasDns !== (value.action === 'verify-hostname-owned-rehearsal'))
    throw Error('Explicit owned TXT rehearsal evidence required.');
  let dnsEvidence;
  if (hasDns) {
    const d = supportFields(value.dnsEvidence, ['policy', 'queryName', 'records']);
    if (
      d.policy !== 'owned-synthetic-txt-rehearsal-v1' ||
      d.queryName !== '_realtor-platform.' + request.hostname ||
      !Array.isArray(d.records) ||
      d.records.length !== 1 ||
      typeof d.records[0] !== 'string' ||
      d.records[0].length > 512 ||
      !/^realtor-platform-verification=[a-z0-9-]+:[a-z0-9-]+:[A-Za-z0-9_-]{43}$/.test(d.records[0])
    )
      throw Error('Bounded pinned synthetic TXT record required.');
    dnsEvidence = Object.freeze({
      policy: 'owned-synthetic-txt-rehearsal-v1' as const,
      queryName: d.queryName as string,
      records: Object.freeze([...d.records] as string[]),
    });
  }
  let runtime;
  if (hasRuntime) {
    const r = supportFields(value.runtime, [
      'projectId',
      'privacyNoticeVersion',
      'apiOrigin',
      'adminOrigin',
      'features',
    ]);
    const api = validateHostedApiConfig({
      policy: 'realtor-staging-api-v1',
      tenantId: request.tenantId,
      projectId: r.projectId,
      applicationOrigin: r.apiOrigin,
      privacyNoticeVersion: r.privacyNoticeVersion,
    });
    if (typeof r.adminOrigin !== 'string') throw Error('Canonical admin origin required.');
    const admin = new URL(r.adminOrigin),
      apiUrl = new URL(api.applicationOrigin);
    if (
      admin.protocol !== 'https:' ||
      admin.origin !== r.adminOrigin ||
      admin.port ||
      apiUrl.port ||
      !admin.hostname.endsWith('.invalid') ||
      !apiUrl.hostname.endsWith('.invalid') ||
      new Set([admin.origin, api.applicationOrigin, 'https://' + request.hostname]).size !== 3
    )
      throw Error('Separate synthetic origins required.');
    const core = validateDeploymentBrandCore(
      {
        policy: 'realtor-tenant-manifest-v1',
        slug: request.brand.slug,
        brand: request.brand,
        features: r.features,
      },
      request.brand.slug,
    );
    runtime = Object.freeze({
      projectId: api.projectId,
      privacyNoticeVersion: api.privacyNoticeVersion,
      apiOrigin: api.applicationOrigin,
      adminOrigin: admin.origin,
      features: core.features,
    });
  }
  return Object.freeze({
    policy: 'synthetic-company-owner-command-v1' as const,
    action: value.action as string,
    request,
    decision,
    ...(runtime ? { runtime } : {}),
    ...(dnsEvidence ? { dnsEvidence } : {}),
  });
}

/** One explicit command per invocation. No account creation, delivery or activation side effect. */
export async function runCompanyOwnerCommand(
  input: unknown,
  options: Parameters<typeof createDurableCompanyOnboarding>[0] & { namespaceDirectory?: string },
) {
  const command = validateCompanyOwnerCommand(input);
  const issuer = validateCompanyOwnerIssuer(options.issuer);
  if (
    ['runtime-plan', 'prepare-media'].includes(command.action) &&
    (!issuer.firebaseProjectId ||
      (command.runtime && command.runtime.projectId !== issuer.firebaseProjectId))
  )
    throw Error('Matching Firebase owner project required.');
  if (
    command.action === 'prepare-media' &&
    (typeof options.namespaceDirectory !== 'string' || !path.isAbsolute(options.namespaceDirectory))
  )
    throw Error('Pinned namespace directory required.');
  const dns = command.dnsEvidence;
  const flow = createDurableCompanyOnboarding({
    ...options,
    ...(dns
      ? {
          lookupTxt: async (name: string) => {
            if (name !== dns.queryName) throw Error('Pinned synthetic TXT query required.');
            return dns.records;
          },
        }
      : {}),
  });
  const binding = async () =>
    options.database.transaction(async (q) => {
      const result = await q.query(
        'SELECT app_provision.read_company_owner_runtime_binding($1) AS value',
        [command.request.operationId],
      );
      if (result.rows.length !== 1) throw Error('Active owner binding required.');
      const b = supportFields(result.rows[0]!.value, [
        'policy',
        'operationId',
        'tenantId',
        'projectId',
        'authTenantId',
      ]);
      if (
        b.policy !== 'company-owner-runtime-binding-v1' ||
        b.operationId !== command.request.operationId ||
        b.tenantId !== command.request.tenantId ||
        b.projectId !== issuer.firebaseProjectId ||
        b.authTenantId !== ''
      )
        throw Error('Active matching default Firebase owner project required.');
      return b;
    });
  try {
    switch (command.action) {
      case 'register':
        return await flow.register(command.request);
      case 'read':
        return await flow.read(command.request);
      case 'prepare-namespace':
        return await flow.prepareNamespace(command.request);
      case 'verify-hostname':
        return await flow.verifyHostname(command.request);
      case 'verify-hostname-owned-rehearsal':
        return Object.freeze({
          policy: 'owned-synthetic-hostname-receipt-v1',
          realDnsOwnershipVerified: false,
          onboarding: await flow.verifyHostname(command.request),
        });
      case 'read-invitation':
        return await flow.readInvitation(command.request);
      case 'change-invitation':
        return await flow.changeInvitation(command.request, command.decision);
      case 'runtime-plan': {
        const receipt = await flow.read(command.request);
        await binding();
        const result = createCompanyRuntimePlan({
          policy: 'synthetic-company-runtime-plan-v1',
          request: command.request,
          receipt,
          ...command.runtime,
        });
        await binding();
        return result;
      }
      case 'prepare-media': {
        const receipt = await flow.read(command.request);
        await binding();
        const runtime = await openCompanyMediaRuntime({
          mode: 'synthetic-company-media-runtime-v1',
          request: command.request,
          receipt,
          rootDirectory: options.namespaceDirectory!,
        });
        try {
          await binding();
          return Object.freeze({
            policy: 'company-owner-media-receipt-v1',
            operationId: command.request.operationId,
            tenantId: command.request.tenantId,
            storageRootId: receipt.storageRootId,
            storeId: runtime.store.storeId,
          });
        } finally {
          await runtime.store.close();
        }
      }
      default:
        throw Error('Owner command unavailable.');
    }
  } finally {
    flow.close();
  }
}
