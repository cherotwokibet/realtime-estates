/** Separate opt-in customer route bridge. Guest/public forwarding remains anonymous. */
export async function routePilotCustomerRequest(request, response, origin) {
  const raw = request.url ?? '';
  const url = new URL(raw, 'http://127.0.0.1');
  const grant = request.method === 'POST' && url.pathname === '/dev/mobile-customer/session';
  const customer =
    /^\/v2\/customer\/(?:account|favourites(?:\/[0-9a-f-]{36})?|favourite-operations\/[0-9a-f-]{36})$/.test(
      url.pathname,
    ) && ['GET', 'POST'].includes(request.method);
  if (!grant && !customer) return false;
  const refuse = () => {
    response.writeHead(403, { 'Cache-Control': 'no-store' });
    response.end('{}');
    return true;
  };
  if (
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    url.origin !== 'http://127.0.0.1' ||
    request.headers.origin ||
    request.headers.cookie ||
    request.headers['sec-fetch-site'] ||
    request.headers['transfer-encoding']
  )
    return refuse();
  const headers = {};
  if (grant) {
    const persona = request.headers['x-realtor-preview-customer'];
    if (!['a', 'b'].includes(persona) || request.headers.authorization || url.search)
      return refuse();
    headers['x-realtor-preview-customer'] = persona;
  } else {
    const auth = request.headers.authorization;
    if (typeof auth !== 'string' || auth.length > 8192) return refuse();
    headers.authorization = auth;
  }
  const chunks = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > 2048) return refuse();
    chunks.push(part);
  }
  const body = Buffer.concat(chunks);
  if ((grant || request.method === 'GET') && body.length) return refuse();
  if (customer && request.method === 'POST') headers['content-type'] = 'application/json';
  const upstream = await fetch(origin + url.pathname + url.search, {
    method: request.method,
    headers,
    ...(customer && request.method === 'POST' ? { body } : {}),
  });
  const data = Buffer.from(await upstream.arrayBuffer());
  if (data.length > 65536) return refuse();
  response.writeHead(upstream.status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': String(data.length),
  });
  response.end(data);
  return true;
}
