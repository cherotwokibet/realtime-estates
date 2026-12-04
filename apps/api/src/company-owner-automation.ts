import {
  supportFields,
  validateCompanyOnboarding,
  validateOwnerInvitationDecision,
} from '@realtor/domain';
import { createDurableCompanyOnboarding } from './durable-company-onboarding.js';

/** Validate before opening a database or namespace. This entry is deliberately synthetic-only. */
export function validateCompanyOwnerCommand(input: unknown) {
  const value = supportFields(input, ['policy', 'action', 'request', 'decision']);
  const actions = [
    'register',
    'read',
    'prepare-namespace',
    'verify-hostname',
    'read-invitation',
    'change-invitation',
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
  return Object.freeze({
    policy: 'synthetic-company-owner-command-v1' as const,
    action: value.action as string,
    request,
    decision,
  });
}

/** One explicit command per invocation. No account creation, delivery or activation side effect. */
export async function runCompanyOwnerCommand(
  input: unknown,
  options: Parameters<typeof createDurableCompanyOnboarding>[0],
) {
  const command = validateCompanyOwnerCommand(input);
  const flow = createDurableCompanyOnboarding(options);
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
      case 'read-invitation':
        return await flow.readInvitation(command.request);
      case 'change-invitation':
        return await flow.changeInvitation(command.request, command.decision);
      default:
        throw Error('Owner command unavailable.');
    }
  } finally {
    flow.close();
  }
}
