import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const raw = readFileSync(0, 'utf8');
const input = JSON.parse(raw);
const snapshot = {
  receivedDigest: createHash('sha256').update(raw).digest('hex'),
  argvContainsCredential: process.argv.some((x) => x.includes(input.bearerToken)),
  environmentContainsCredential: Object.values(process.env).some((x) =>
    x.includes(input.bearerToken),
  ),
  nodeOptionsAbsent: process.env.NODE_OPTIONS === undefined,
  endedWithOneFrame: raw.endsWith('\n') && raw.split('\n').length === 2,
};
writeFileSync('bootstrap-facts.json', JSON.stringify(snapshot), { flag: 'wx' });
// Native NUL handles must prevent either child stream from corrupting or exposing
// the native terminal protocol. This is a synthetic sentinel, not a real bearer.
process.stdout.write(input.bearerToken);
process.stderr.write(input.bearerToken);
if (process.argv[2] === 'hang') setInterval(() => {}, 1000);
