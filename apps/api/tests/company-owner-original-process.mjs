import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
/** Key/owned connection stay on stdin, never shell arguments, environment values or output. */
export async function recoverOwnerOriginalInFreshProcess(value) {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('./company-owner-original-child.mjs', import.meta.url))],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      env: { ...process.env, NODE_ENV: 'test', REALTOR_OWNER_JOURNAL_CHILD: 'owned-synthetic-v1' },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10000,
    },
  );
  let out = '',
    err = '';
  child.stdout.on('data', (b) => (out += b));
  child.stderr.on('data', (b) => (err += b));
  const ended = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) =>
      code === 0
        ? resolve()
        : reject(Error('Owned child failed: ' + (signal ?? code) + ' ' + err.slice(-1000))),
    );
  });
  child.stdin.end(JSON.stringify(value));
  await ended;
  return JSON.parse(out);
}
