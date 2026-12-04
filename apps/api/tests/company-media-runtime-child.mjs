import { createHash } from 'node:crypto';
import { openCompanyMediaRuntime } from '../dist/company-media-runtime.js';
let input = '';
for await (const chunk of process.stdin) {
  input += chunk;
  if (input.length > 16384) throw Error('Owned fixture too large');
}
const { options, reference } = JSON.parse(input);
const runtime = await openCompanyMediaRuntime(options);
try {
  const value = await runtime.store.read(reference);
  process.stdout.write(
    JSON.stringify({
      storeId: value.receipt.storeId,
      sha256: createHash('sha256').update(value.data).digest('hex'),
    }),
  );
} finally {
  await runtime.store.close();
}
