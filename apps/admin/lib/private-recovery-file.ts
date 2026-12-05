import { recoveryLimits, type RecoveryKind } from './private-recovery-contract.ts';

/** File.text cannot be cancelled; late completion is ignored after timeout or workspace disposal. */
export async function readRecoveryFile(
  file: Pick<File, 'size' | 'text'>,
  caller: AbortSignal,
  kind: RecoveryKind = 'settings',
): Promise<string> {
  const limit = recoveryLimits(kind).wire;
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > limit)
    throw Error('Bounded encrypted file required.');
  const signal = AbortSignal.any([caller, AbortSignal.timeout(12000)]);
  signal.throwIfAborted();
  let abort: () => void = () => {};
  try {
    const raw = await Promise.race([
      new Promise<never>((_, reject) => {
        abort = () => reject(Error('Recovery file reading cancelled.'));
        signal.addEventListener('abort', abort, { once: true });
      }),
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return file.text();
      }),
    ]);
    signal.throwIfAborted();
    if (typeof raw !== 'string' || new TextEncoder().encode(raw).byteLength > limit)
      throw Error('Bounded encrypted file required.');
    return raw;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
