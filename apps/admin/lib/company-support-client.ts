import {
  PLATFORM_SUPPORT_UUID,
  parsePlatformSupportJson,
  validateSupportApprovalOriginalCommand,
  validateCompanySupportBrowserAccess,
  validateCompanySupportBrowserView,
  validateCompanySupportBrowserAudit,
  type SupportApprovalOriginalCommand,
} from '@realtor/domain';
import { readBrowserDecodedJson } from './browser-decoded-json.ts';
export type CompanySupportAccess = ReturnType<typeof validateCompanySupportBrowserAccess>;
export class CompanySupportClientError extends Error {
  constructor(readonly kind: 'access' | 'unavailable' | 'uncertain' | 'busy') {
    super('Company support request unavailable.');
  }
}
/** One deliberate command per call. Never creates a replacement approval after an uncertain reply. */
export function createCompanySupportClient(transport: typeof fetch = fetch) {
  let writing = false;
  async function request(
    path: string,
    signal: AbortSignal,
    body?: unknown,
    access?: CompanySupportAccess,
  ) {
    if (signal.aborted) throw new CompanySupportClientError('unavailable');
    if (body !== undefined && (!access || Date.now() >= access.authority.expiresAt))
      throw new CompanySupportClientError('access');
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    try {
      const response = await transport(path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...(body !== undefined
            ? { 'content-type': 'application/json', 'x-csrf-token': access!.csrf }
            : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: timeout,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new CompanySupportClientError(
          body !== undefined
            ? 'uncertain'
            : [401, 403].includes(response.status)
              ? 'access'
              : 'unavailable',
        );
      }
      return await readBrowserDecodedJson(response, 65536, timeout, parsePlatformSupportJson);
    } catch (error) {
      if (body !== undefined) throw new CompanySupportClientError('uncertain');
      if (error instanceof CompanySupportClientError) throw error;
      throw new CompanySupportClientError('unavailable');
    }
  }
  async function access(signal: AbortSignal) {
    return validateCompanySupportBrowserAccess(
      await request('/company/support/api/session', signal),
      Date.now(),
    );
  }
  async function view(
    path: string,
    current: CompanySupportAccess,
    signal: AbortSignal,
    body?: unknown,
    grant?: string,
  ) {
    const value = validateCompanySupportBrowserView(
      await request(path, signal, body, current),
      current.authority.tenantId,
      Date.now(),
      grant,
    );
    if (value.authority.actorId !== current.authority.actorId)
      throw new CompanySupportClientError(body !== undefined ? 'uncertain' : 'access');
    return value;
  }
  async function write(
    path: string,
    current: CompanySupportAccess,
    signal: AbortSignal,
    body: unknown,
    grant?: string,
  ) {
    if (writing) throw new CompanySupportClientError('busy');
    writing = true;
    try {
      return await view(path, current, signal, body, grant);
    } catch (error) {
      if (error instanceof CompanySupportClientError && ['busy', 'access'].includes(error.kind))
        throw error;
      throw new CompanySupportClientError('uncertain');
    } finally {
      writing = false;
    }
  }
  return Object.freeze({
    access,
    audit: async (
      current: CompanySupportAccess,
      grant: string,
      after: string | null,
      signal: AbortSignal,
    ) => {
      if (
        !PLATFORM_SUPPORT_UUID.test(grant) ||
        (after !== null && !PLATFORM_SUPPORT_UUID.test(after))
      )
        throw new CompanySupportClientError('unavailable');
      const value = validateCompanySupportBrowserAudit(
        await request(
          '/company/support/api/grants/' + grant + '/audit' + (after === null ? '' : '/' + after),
          signal,
        ),
        current.authority.tenantId,
        grant,
        after,
        Date.now(),
      );
      if (value.authority.actorId !== current.authority.actorId)
        throw new CompanySupportClientError('access');
      return value;
    },
    original: (current: CompanySupportAccess, signal: AbortSignal) =>
      view('/company/support/api/original', current, signal),
    submit: (
      current: CompanySupportAccess,
      command: SupportApprovalOriginalCommand,
      signal: AbortSignal,
    ) => {
      const original = validateSupportApprovalOriginalCommand(command);
      return write(
        '/company/support/api/approvals',
        current,
        signal,
        original,
        original.operationId,
      );
    },
    resolve: (
      current: CompanySupportAccess,
      operationId: string,
      action: 'recover' | 'retry' | 'acknowledge',
      signal: AbortSignal,
    ) => {
      if (!PLATFORM_SUPPORT_UUID.test(operationId))
        throw new CompanySupportClientError('unavailable');
      return write(
        '/company/support/api/original',
        current,
        signal,
        { operationId, action },
        operationId,
      );
    },
    read: (current: CompanySupportAccess, grant: string, signal: AbortSignal) => {
      if (!PLATFORM_SUPPORT_UUID.test(grant)) throw new CompanySupportClientError('unavailable');
      return view('/company/support/api/grants/' + grant, current, signal, undefined, grant);
    },
    revoke: (current: CompanySupportAccess, grant: string, signal: AbortSignal) => {
      if (!PLATFORM_SUPPORT_UUID.test(grant)) throw new CompanySupportClientError('unavailable');
      return write('/company/support/api/grants/' + grant + '/revoke', current, signal, {}, grant);
    },
  });
}
