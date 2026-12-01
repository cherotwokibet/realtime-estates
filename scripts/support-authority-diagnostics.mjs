/** Owned rehearsal diagnostics accept only phase/reason codes and relative numeric timings. */
export function supportAuthorityDiagnostic(line) {
  const prefix = 'Owned support authority refusal: ';
  const offset = line.indexOf(prefix);
  if (offset < 0 || line.length > 2048) return null;
  try {
    const v = JSON.parse(line.slice(offset + prefix.length));
    if (
      !v ||
      Array.isArray(v) ||
      Object.keys(v).sort().join(',') !== 'elapsedMs,leadMs,phase,reason,status' ||
      !['configuration', 'transport', 'http', 'body', 'clock', 'validation'].includes(v.phase) ||
      ![
        'unavailable',
        'invalid-timestamp',
        'invalid-clock',
        'clock-lead',
        'settle-budget',
        'clock-reversed',
        'aborted',
        'attempt-budget',
      ].includes(v.reason) ||
      ![v.leadMs, v.elapsedMs].every(
        (n) => n === null || (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e16),
      ) ||
      !(v.status === null || (Number.isInteger(v.status) && v.status >= 100 && v.status <= 599))
    )
      return null;
    return {
      phase: v.phase,
      reason: v.reason,
      leadMs: v.leadMs,
      elapsedMs: v.elapsedMs,
      status: v.status,
    };
  } catch {
    return null;
  }
}
