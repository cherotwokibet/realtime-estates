import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
/** Owned CI process helper; private envelope only on stdin, never in diagnostics. */
export async function launchOwnerBrowserBackend(value) {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../../../scripts/owner-browser-backend.mjs', import.meta.url))],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      env: { ...process.env, NODE_ENV: 'test', APP_ENV: 'synthetic' },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let stdout = '',
    stderr = '',
    readyResolve,
    readyReject,
    settled = false;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const timer = setTimeout(() => readyReject(Error('Owned backend startup deadline')), 15000);
  const exited = new Promise((resolve) =>
    child.once('close', (code) => {
      if (!settled) readyReject(Error('Owned backend exited before ready'));
      resolve(code);
    }),
  );
  child.once('error', () => readyReject(Error('Owned backend startup unavailable')));
  child.stdout.on('data', (b) => {
    stdout += b;
    if (stdout.length > 4096) readyReject(Error('Unexpected backend output'));
    if (stdout.includes('\n') && !settled) {
      settled = true;
      try {
        readyResolve(JSON.parse(stdout.trim()));
      } catch {
        readyReject(Error('Unexpected backend readiness'));
      }
    }
  });
  child.stderr.on('data', (b) => {
    stderr = (stderr + b).slice(-4096);
  });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(value));
  const stop = async () => {
    clearTimeout(timer);
    if (child.exitCode !== null || child.signalCode !== null) {
      await exited;
      return;
    }
    child.kill();
    let stopTimer;
    try {
      await Promise.race([
        exited,
        new Promise((resolve) => {
          stopTimer = setTimeout(resolve, 5000);
        }),
      ]);
    } finally {
      clearTimeout(stopTimer);
    }
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
  };
  try {
    const receipt = await ready;
    clearTimeout(timer);
    return { receipt, stop, exited, output: () => ({ stdout, stderr }) };
  } catch (error) {
    await stop();
    throw error;
  }
}
