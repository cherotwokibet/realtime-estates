export class ObservationTimeError extends Error {
  constructor(
    readonly reason:
      | 'invalid-timestamp'
      | 'invalid-clock'
      | 'clock-lead'
      | 'settle-budget'
      | 'clock-reversed'
      | 'aborted'
      | 'attempt-budget',
    readonly leadMs: number | null = null,
    readonly elapsedMs: number | null = null,
  ) {
    super('Observation unavailable.');
  }
}
/** Never accepts a future observation or moves its expiry. Small process clock leads may settle. */
export async function currentObservationTime(
  value: unknown,
  signal: AbortSignal,
  clocks: {
    wall?: () => number;
    monotonic?: () => number;
    pause?: () => Promise<void>;
  } = {},
) {
  const field =
    value && typeof value === 'object'
      ? Object.getOwnPropertyDescriptor(value, 'checkedAt')
      : undefined;
  const checkedAt = field && 'value' in field ? field.value : undefined;
  if (!Number.isSafeInteger(checkedAt) || checkedAt < 0)
    throw new ObservationTimeError('invalid-timestamp');
  const wall = clocks.wall ?? Date.now;
  const monotonic = clocks.monotonic ?? (() => performance.now());
  const pause = clocks.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 1)));
  let now = wall();
  const started = monotonic();
  if (signal.aborted) throw new ObservationTimeError('aborted');
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(started) || started < 0)
    throw new ObservationTimeError('invalid-clock');
  const lead = checkedAt - now;
  if (lead > 25) throw new ObservationTimeError('clock-lead', lead);
  let previous = started,
    attempts = 0;
  while (checkedAt > now) {
    if (++attempts > 25) throw new ObservationTimeError('attempt-budget', lead);
    await pause();
    const observed = monotonic(),
      elapsed = observed - started;
    now = wall();
    if (signal.aborted) throw new ObservationTimeError('aborted', lead, elapsed);
    if (observed < previous || elapsed < 0)
      throw new ObservationTimeError('clock-reversed', lead, elapsed);
    if (elapsed > 25) throw new ObservationTimeError('settle-budget', lead, elapsed);
    if (!Number.isFinite(elapsed) || !Number.isSafeInteger(now) || now < 0)
      throw new ObservationTimeError('invalid-clock', lead);
    previous = observed;
  }
  return now;
}
