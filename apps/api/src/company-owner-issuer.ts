/** Local owner commands support legacy owned issuers and Google's canonical fixed project issuer. */
export function validateCompanyOwnerIssuer(value: unknown) {
  if (typeof value !== 'string') throw Error('Canonical owner issuer required.');
  const issuer = new URL(value);
  if (
    issuer.protocol !== 'https:' ||
    issuer.username ||
    issuer.password ||
    issuer.search ||
    issuer.hash ||
    issuer.href.replace(/\/$/, '') !== value
  )
    throw Error('Canonical owner issuer required.');
  const match = /^https:\/\/securetoken\.google\.com\/([a-z][a-z0-9-]{4,28}[a-z0-9])$/.exec(value);
  if (!issuer.hostname.endsWith('.invalid') && !match) throw Error('Owned issuer required.');
  return Object.freeze({ issuer: value, firebaseProjectId: match?.[1] ?? null });
}
