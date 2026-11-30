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
  if (!Number.isSafeInteger(checkedAt) || checkedAt < 0) throw Error('Observation unavailable.');
  const wall = clocks.wall ?? Date.now;
  const monotonic = clocks.monotonic ?? (() => performance.now());
  const pause = clocks.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 1)));
  let now = wall();
  const started = monotonic();
  if (
    signal.aborted ||
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isFinite(started) ||
    started < 0 ||
    checkedAt - now > 25
  )
    throw Error('Observation unavailable.');
  let previous = started,
    attempts = 0;
  while (checkedAt > now) {
    if (++attempts > 25) throw Error('Observation unavailable.');
    await pause();
    const observed = monotonic(),
      elapsed = observed - started;
    now = wall();
    if (
      signal.aborted ||
      !Number.isFinite(elapsed) ||
      observed < previous ||
      elapsed < 0 ||
      elapsed > 25 ||
      !Number.isSafeInteger(now) ||
      now < 0
    )
      throw Error('Observation unavailable.');
    previous = observed;
  }
  return now;
}
