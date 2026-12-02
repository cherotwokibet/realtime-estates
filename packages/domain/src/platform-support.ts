/** Synthetic support consent contracts. A current status is an observation, never an access lease. */
export const PLATFORM_SUPPORT_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function parsePlatformSupportJson(source: string): unknown {
  if (new TextEncoder().encode(source).length > 65536) throw Error('Support JSON too large.');
  const parsed: unknown = JSON.parse(source),
    stack: (Set<string> | null)[] = [];
  const tokens =
    source.match(
      /"(?:\\[\s\S]|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\]:,]/g,
    ) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t === '{') stack.push(new Set());
    else if (t === '[') stack.push(null);
    else if (t === '}' || t === ']') stack.pop();
    else if (t.startsWith('"') && tokens[i + 1] === ':') {
      const key = JSON.parse(t) as string,
        keys = stack.at(-1);
      if (!keys || keys.has(key)) throw Error('Duplicate support field.');
      keys.add(key);
      if (key === 'durationSeconds' && !/^[1-9][0-9]*$/.test(tokens[i + 2] ?? ''))
        throw Error('Whole duration required.');
    }
  }
  return parsed;
}
export function supportFields(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw Error('Invalid support record.');
  const ds = Object.getOwnPropertyDescriptors(value);
  if (
    Reflect.ownKeys(value).length !== fields.length ||
    fields.some((k) => !ds[k]?.enumerable || !('value' in ds[k]!))
  )
    throw Error('Invalid support record.');
  return Object.fromEntries(fields.map((k) => [k, ds[k]!.value]));
}
const id = (v: unknown): string => {
  if (typeof v !== 'string' || !PLATFORM_SUPPORT_UUID.test(v)) throw Error('Invalid support ID.');
  return v;
};
const ms = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 8640000000000000)
    throw Error('Invalid support time.');
  return v;
};
export interface SupportApproval {
  readonly operatorId: string;
  readonly durationSeconds: number;
  readonly reason: string;
}
export interface SupportApprovalOriginalCommand extends SupportApproval {
  readonly operationId: string;
}
export function validateSupportApprovalOriginalCommand(
  value: unknown,
): SupportApprovalOriginalCommand {
  const v = supportFields(value, ['operationId', 'operatorId', 'durationSeconds', 'reason']);
  return {
    operationId: id(v.operationId),
    ...validateSupportApproval({
      operatorId: v.operatorId,
      durationSeconds: v.durationSeconds,
      reason: v.reason,
    }),
  };
}
export function validateSupportSession(value: unknown, now: number) {
  const v = supportFields(value, ['policy', 'tenantId', 'actorId', 'checkedAt', 'expiresAt']);
  const checkedAt = ms(v.checkedAt),
    expiresAt = ms(v.expiresAt);
  if (
    v.policy !== 'synthetic-company-support-session-v1' ||
    !Number.isSafeInteger(now) ||
    now < 0 ||
    checkedAt > now ||
    now >= expiresAt ||
    expiresAt - checkedAt > 15000 ||
    expiresAt <= checkedAt
  )
    throw Error('Current support session required.');
  return {
    policy: v.policy,
    tenantId: id(v.tenantId),
    actorId: id(v.actorId),
    checkedAt,
    expiresAt,
  };
}
export function validateSupportApproval(value: unknown): SupportApproval {
  const v = supportFields(value, ['operatorId', 'durationSeconds', 'reason']);
  if (
    typeof v.durationSeconds !== 'number' ||
    !Number.isInteger(v.durationSeconds) ||
    v.durationSeconds < 60 ||
    v.durationSeconds > 3600 ||
    typeof v.reason !== 'string' ||
    v.reason !== v.reason.trim() ||
    v.reason.normalize('NFC') !== v.reason ||
    [...v.reason].length < 1 ||
    [...v.reason].length > 500 ||
    /[\u0000-\u001f\u007f-\u009f<>\u202a-\u202e\u2066-\u2069]/u.test(v.reason)
  )
    throw Error('Invalid support approval.');
  return { operatorId: id(v.operatorId), durationSeconds: v.durationSeconds, reason: v.reason };
}
export interface SupportOriginal {
  readonly grantId: string;
  readonly tenantId: string;
  readonly approverId: string;
  readonly request: SupportApproval;
  readonly approvedAt: number;
  readonly expiresAt: number;
}
export function validateSupportOriginal(value: unknown): SupportOriginal {
  const v = supportFields(value, [
    'grantId',
    'tenantId',
    'approverId',
    'request',
    'approvedAt',
    'expiresAt',
  ]);
  const request = validateSupportApproval(v.request),
    approvedAt = ms(v.approvedAt),
    expiresAt = ms(v.expiresAt);
  if (expiresAt - approvedAt !== request.durationSeconds * 1000)
    throw Error('Invalid support duration.');
  return {
    grantId: id(v.grantId),
    tenantId: id(v.tenantId),
    approverId: id(v.approverId),
    request,
    approvedAt,
    expiresAt,
  };
}
export interface SupportState {
  readonly original: SupportOriginal;
  readonly current: {
    readonly available: boolean;
    readonly revokedAt: number | null;
    readonly checkedAt: number;
  };
  readonly audit: readonly {
    readonly eventId: string;
    readonly actorId: string;
    readonly kind: 'approved' | 'revoked' | 'support_summary_read';
    readonly occurredAt: number;
  }[];
  readonly auditTruncated: boolean;
}
/** Pure authority recheck for an already buffered summary; never authorizes a different read/deadline. */
export function validateOperatorSupportAuthority(
  value: unknown,
  expected: { validUntil: number; summary: { tenantId: string; grantId: string } },
  now: number,
) {
  const v = supportFields(value, [
    'policy',
    'tenantId',
    'grantId',
    'validUntil',
    'checkedAt',
    'observedUntil',
  ]);
  const validUntil = ms(v.validUntil),
    checkedAt = ms(v.checkedAt),
    observedUntil = ms(v.observedUntil);
  if (
    v.policy !== 'synthetic-platform-support-authority-v1' ||
    id(v.tenantId) !== expected.summary.tenantId ||
    id(v.grantId) !== expected.summary.grantId ||
    validUntil !== expected.validUntil ||
    !Number.isSafeInteger(now) ||
    now < checkedAt ||
    now >= observedUntil ||
    observedUntil <= checkedAt ||
    observedUntil > validUntil ||
    observedUntil - checkedAt > 15000
  )
    throw Error('Support authority unavailable.');
  return { checkedAt, observedUntil, validUntil };
}

export function validateOperatorSupportRead(value: unknown, grant: string, now: number) {
  const v = supportFields(value, ['policy', 'summary', 'validUntil']),
    s = supportFields(v.summary, [
      'tenantId',
      'grantId',
      'auditId',
      'listingCount',
      'pendingReviewCount',
    ]);
  const validUntil = ms(v.validUntil);
  if (
    v.policy !== 'synthetic-platform-support-v1' ||
    id(s.grantId) !== id(grant) ||
    !Number.isSafeInteger(now) ||
    now >= validUntil ||
    validUntil - now > 3600000
  )
    throw Error('Expired support read.');
  for (const k of ['listingCount', 'pendingReviewCount'])
    if (typeof s[k] !== 'number' || !Number.isSafeInteger(s[k]) || (s[k] as number) < 0)
      throw Error('Invalid support count.');
  return {
    validUntil,
    summary: {
      tenantId: id(s.tenantId),
      grantId: id(s.grantId),
      auditId: id(s.auditId),
      listingCount: s.listingCount as number,
      pendingReviewCount: s.pendingReviewCount as number,
    },
  };
}
/** A browser observation cannot renew the original grant or retain counts beyond 15 seconds. */
export function validateOperatorBrowserSupportRead(value: unknown, grant: string, now: number) {
  const v = supportFields(value, ['policy', 'summary', 'validUntil', 'observedUntil']);
  if (v.policy !== 'synthetic-operator-browser-support-v1')
    throw Error('Invalid browser support read.');
  const captured = validateOperatorSupportRead(
    { policy: 'synthetic-platform-support-v1', summary: v.summary, validUntil: v.validUntil },
    grant,
    now,
  );
  const observedUntil = ms(v.observedUntil);
  if (observedUntil <= now || observedUntil > captured.validUntil || observedUntil - now > 15000)
    throw Error('Expired browser support observation.');
  return { ...captured, observedUntil };
}
export function validateOperatorDirectory(value: unknown, now: number) {
  const v = supportFields(value, ['policy', 'items', 'after', 'limit', 'checkedAt', 'validUntil']);
  const checkedAt = ms(v.checkedAt),
    validUntil = ms(v.validUntil);
  if (
    v.policy !== 'synthetic-platform-directory-lease-v1' ||
    !Number.isSafeInteger(now) ||
    now < checkedAt ||
    now >= validUntil ||
    validUntil <= checkedAt ||
    validUntil - checkedAt > 15000 ||
    v.limit !== 25 ||
    v.after !== null ||
    !Array.isArray(v.items) ||
    v.items.length > 25
  )
    throw Error('Invalid operator directory.');
  let previous = '';
  const items = v.items.map((x) => {
    const r = supportFields(x, ['tenantId', 'slug', 'displayName', 'enabled']),
      tenantId = id(r.tenantId);
    if (
      tenantId <= previous ||
      typeof r.slug !== 'string' ||
      r.slug.length > 100 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(r.slug) ||
      typeof r.displayName !== 'string' ||
      r.displayName.length < 1 ||
      r.displayName.length > 160 ||
      r.displayName !== r.displayName.trim() ||
      /[\u0000-\u001f\u007f<>]/.test(r.displayName) ||
      typeof r.enabled !== 'boolean'
    )
      throw Error('Invalid operator directory.');
    previous = tenantId;
    return { tenantId, slug: r.slug, displayName: r.displayName, enabled: r.enabled };
  });
  return { items, checkedAt, validUntil };
}
export function validateSupportState(value: unknown): SupportState {
  const v = supportFields(value, ['original', 'current', 'audit', 'auditTruncated']),
    original = validateSupportOriginal(v.original),
    c = supportFields(v.current, ['available', 'revokedAt', 'checkedAt']);
  const checkedAt = ms(c.checkedAt),
    revokedAt = c.revokedAt === null ? null : ms(c.revokedAt);
  if (
    typeof c.available !== 'boolean' ||
    typeof v.auditTruncated !== 'boolean' ||
    !Array.isArray(v.audit) ||
    v.audit.length > 50 ||
    checkedAt < original.approvedAt ||
    (revokedAt !== null && (revokedAt < original.approvedAt || revokedAt > checkedAt)) ||
    (c.available && (revokedAt !== null || checkedAt >= original.expiresAt))
  )
    throw Error('Invalid support status.');
  const seen = new Set<string>();
  let previous = Infinity;
  const audit = v.audit.map((a) => {
    const r = supportFields(a, ['eventId', 'actorId', 'kind', 'occurredAt']);
    const eventId = id(r.eventId),
      occurredAt = ms(r.occurredAt);
    if (
      seen.has(eventId) ||
      occurredAt > previous ||
      occurredAt < original.approvedAt ||
      occurredAt > checkedAt ||
      !['approved', 'revoked', 'support_summary_read'].includes(r.kind as string)
    )
      throw Error('Invalid support audit.');
    seen.add(eventId);
    previous = occurredAt;
    return {
      eventId,
      actorId: id(r.actorId),
      kind: r.kind as SupportState['audit'][number]['kind'],
      occurredAt,
    };
  });
  return {
    original,
    current: { available: c.available, revokedAt, checkedAt },
    audit,
    auditTruncated: v.auditTruncated,
  };
}

/** Current company-admin observation; public CSRF only, never a provider token or role claim. */
export function validateCompanySupportBrowserAccess(value: unknown, now: number) {
  const v = supportFields(value, ['policy', 'authority', 'csrf']);
  if (
    v.policy !== 'synthetic-company-browser-access-v1' ||
    typeof v.csrf !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(v.csrf)
  )
    throw Error('Current company support access required.');
  return { authority: validateSupportSession(v.authority, now), csrf: v.csrf };
}
export function validateCompanySupportBrowserView(
  value: unknown,
  tenantId: string,
  now: number,
  expectedGrant?: string,
) {
  const v = supportFields(value, ['policy', 'authority', 'original', 'resolution', 'state']);
  if (
    v.policy !== 'synthetic-company-browser-support-v1' ||
    !['empty', 'pending', 'missing', 'found', 'read'].includes(v.resolution as string)
  )
    throw Error('Invalid company support view.');
  const authority = validateSupportSession(v.authority, now);
  if (authority.tenantId !== id(tenantId)) throw Error('Crossed company support view.');
  const original = v.original === null ? null : validateSupportApprovalOriginalCommand(v.original);
  const state = v.state === null ? null : validateSupportState(v.state);
  if (
    state &&
    (state.original.tenantId !== authority.tenantId ||
      (expectedGrant !== undefined && state.original.grantId !== id(expectedGrant)))
  )
    throw Error('Crossed support approval.');
  if (v.resolution === 'empty' && (original || state)) throw Error('Invalid empty support view.');
  if (['pending', 'missing'].includes(v.resolution as string) && (!original || state))
    throw Error('Invalid pending support view.');
  if (v.resolution === 'read' && !state) throw Error('Support state required.');
  if (v.resolution === 'found') {
    if (
      !original ||
      !state ||
      state.original.grantId !== original.operationId ||
      state.original.approverId !== authority.actorId ||
      JSON.stringify(state.original.request) !==
        JSON.stringify(
          validateSupportApproval({
            operatorId: original.operatorId,
            durationSeconds: original.durationSeconds,
            reason: original.reason,
          }),
        )
    )
      throw Error('Original support approval changed.');
  }
  return {
    authority,
    original,
    resolution: v.resolution as 'empty' | 'pending' | 'missing' | 'found' | 'read',
    state,
  };
}

/** Cursor is an immutable event reference, scoped by SQL to this company and grant. */
export function validateSupportAuditPage(
  value: unknown,
  tenantId: string,
  grantId: string,
  after: string | null,
  now: number,
) {
  const v = supportFields(value, [
    'policy',
    'tenantId',
    'grantId',
    'after',
    'next',
    'limit',
    'checkedAt',
    'items',
  ]);
  const checkedAt = ms(v.checkedAt);
  if (
    v.policy !== 'synthetic-company-support-audit-page-v1' ||
    v.tenantId !== id(tenantId) ||
    v.grantId !== id(grantId) ||
    v.after !== (after === null ? null : id(after)) ||
    v.limit !== 25 ||
    checkedAt > now ||
    now - checkedAt >= 15000 ||
    !Array.isArray(v.items) ||
    v.items.length > 25
  )
    throw Error('Invalid support audit page.');
  const seen = new Set<string>();
  let previous = checkedAt;
  const items = v.items.map((item) => {
    const a = supportFields(item, ['eventId', 'actorId', 'kind', 'occurredAt']);
    const eventId = id(a.eventId),
      actorId = id(a.actorId),
      occurredAt = ms(a.occurredAt);
    if (
      eventId === after ||
      seen.has(eventId) ||
      occurredAt > previous ||
      !['approved', 'revoked', 'support_summary_read'].includes(a.kind as string)
    )
      throw Error('Invalid audit event.');
    seen.add(eventId);
    previous = occurredAt;
    return { eventId, actorId, kind: a.kind as SupportState['audit'][number]['kind'], occurredAt };
  });
  const next = v.next === null ? null : id(v.next);
  if (next !== null && (items.length !== 25 || next !== items.at(-1)?.eventId))
    throw Error('Invalid audit continuation.');
  return { tenantId, grantId, after, next, limit: 25 as const, checkedAt, items };
}
export function validateCompanySupportBrowserAudit(
  value: unknown,
  tenantId: string,
  grantId: string,
  after: string | null,
  now: number,
) {
  const v = supportFields(value, ['policy', 'authority', 'page']);
  if (v.policy !== 'synthetic-company-browser-support-audit-v1')
    throw Error('Invalid browser audit page.');
  const authority = validateSupportSession(v.authority, now);
  if (authority.tenantId !== id(tenantId)) throw Error('Crossed audit company.');
  return { authority, page: validateSupportAuditPage(v.page, tenantId, grantId, after, now) };
}
