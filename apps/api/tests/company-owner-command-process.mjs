import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
/** Owner entry exercised as a separate process; sensitive input travels over its private stdin. */
export async function invokeCompanyOwnerEntry(value, options = {}) {
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('../../../scripts/company-owner-command.mjs', import.meta.url)),
      ...(options.args ?? []),
    ],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      env: { ...process.env, NODE_ENV: options.nodeEnv ?? 'test' },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 20000,
    },
  );
  let stdout = '',
    stderr = '';
  child.stdout.on('data', (b) => (stdout += b));
  child.stderr.on('data', (b) => (stderr += b));
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  child.stdin.on('error', () => {});
  child.stdin.end(typeof value === 'string' ? value : JSON.stringify(value));
  return await done;
}
