import { validateCompanyOnboarding, validateOwnerInvitationDecision } from '@realtor/domain';
import { createCompanyOwnerRecipientEntry } from './company-owner-recipient-entry.js';

/** Explicit, owner-pinned synthetic handler. Constructing it mounts no public route. */
export function createCompanyOwnerRecipientHttp(options: {
  mode?: 'synthetic-owner-recipient-http-v1';
  origin: string;
  recipient: Parameters<typeof createCompanyOwnerRecipientEntry>[0];
}) {
  const origin = new URL(options.origin);
  if (
    options.mode !== 'synthetic-owner-recipient-http-v1' ||
    process.env.NODE_ENV === 'production' ||
    origin.origin !== options.origin ||
    !(
      (origin.protocol === 'https:' && origin.hostname.endsWith('.invalid')) ||
      (origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.port)
    )
  )
    throw Error('Synthetic recipient HTTP disabled.');
  const company = validateCompanyOnboarding(options.recipient.request);
  const invitation =
    options.recipient.invitationDecision === undefined
      ? company.operationId
      : validateOwnerInvitationDecision(options.recipient.invitationDecision).decisionId;
  const pathname = '/owner-invitation/' + invitation;
  const entry = createCompanyOwnerRecipientEntry(options.recipient);
  let closed = false;
  const response = (status: number, value: unknown) =>
    new Response(JSON.stringify(value), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      },
    });
  return Object.freeze({
    /** Contains only a public invitation identifier, never its activation secret. */
    url: origin.origin + pathname,
    async handle(request: Request): Promise<Response> {
      try {
        if (closed || process.env.NODE_ENV === 'production' || request.signal.aborted)
          throw Error('Unavailable');
        const url = new URL(request.url);
        if (url.origin !== origin.origin || url.pathname !== pathname || url.search || url.hash)
          return response(404, { error: 'Invitation unavailable.' });
        // Forwarding headers cannot override the owner-pinned origin or scope.
        let forwarded = false;
        request.headers.forEach((_value, key) => {
          if (key === 'forwarded' || key.startsWith('x-forwarded-')) forwarded = true;
        });
        if (forwarded) throw Error('Proxy authority refused');
        const host = request.headers.get('host');
        if (host !== null && host !== origin.host) throw Error('Host mismatch');
        if (request.method === 'GET')
          return response(200, { companyName: company.brand.companyName, signInRequired: true });
        if (request.method !== 'POST') return response(405, { error: 'Method unavailable.' });
        if (
          request.headers.get('origin') !== origin.origin ||
          request.headers.get('content-type') !== 'application/json' ||
          request.headers.has('content-encoding')
        )
          throw Error('Request refused');
        const bearer = request.headers.get('authorization');
        if (
          !bearer ||
          bearer.length > 8192 ||
          !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer)
        )
          throw Error('Login required');
        const length = request.headers.get('content-length');
        if (length !== null && (!/^(0|[1-9][0-9]*)$/.test(length) || Number(length) > 64))
          throw Error('Body refused');
        const reader = request.body?.getReader();
        if (!reader) throw Error('Body required');
        const chunks: Uint8Array[] = [];
        let size = 0;
        const deadline = Date.now() + 10_000;
        try {
          while (true) {
            if (closed || request.signal.aborted) throw Error('Unavailable');
            const next = await new Promise<ReadableStreamReadResult<Uint8Array>>(
              (resolve, reject) => {
                const abort = () => reject(Error('Unavailable'));
                const timer = setTimeout(abort, Math.max(0, deadline - Date.now()));
                request.signal.addEventListener('abort', abort, { once: true });
                reader
                  .read()
                  .then(resolve, reject)
                  .finally(() => {
                    clearTimeout(timer);
                    request.signal.removeEventListener('abort', abort);
                  });
                if (request.signal.aborted) abort();
              },
            );
            if (next.done) break;
            size += next.value.byteLength;
            if (size > 64) throw Error('Body refused');
            chunks.push(next.value);
          }
        } finally {
          void reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        const body = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          body.set(chunk, offset);
          offset += chunk.byteLength;
        }
        if (
          (length !== null && Number(length) !== size) ||
          !/^[ \r\n\t]*\{[ \r\n\t]*\}[ \r\n\t]*$/.test(
            new TextDecoder('utf-8', { fatal: true }).decode(body),
          )
        )
          throw Error('Recipient authority fields refused');
        if (closed || request.signal.aborted) throw Error('Unavailable');
        const receipt = await entry.claim(bearer.slice(7));
        // Disconnects withhold the response; they cannot undo an already committed claim.
        if (closed || request.signal.aborted) throw Error('Unavailable');
        return response(200, {
          receipt: {
            policy: 'company-owner-http-receipt-v1',
            invitationId: invitation,
            tenantId: receipt.tenantId,
            ownerActivated: receipt.ownerClaimedBy !== null,
          },
        });
      } catch {
        return response(403, {
          error: 'Invitation unavailable. Sign in again or contact the operator.',
        });
      }
    },
    close() {
      closed = true;
      entry.close();
    },
  });
}
