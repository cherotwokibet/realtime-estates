import test from 'node:test';
import assert from 'node:assert/strict';
import { createDevelopmentServer } from '../dist/http.js';
import {
  bindPrivateResponseRelease,
  releasePrivateResponse,
} from '../dist/private-response-release.js';
const latch = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
for (const allowed of [true, false])
  test('Node buffers the complete body before the private release check: ' + allowed, async () => {
    const bodyReady = latch(),
      finishBody = latch(),
      events = [];
    let guardCalls = 0;
    const server = createDevelopmentServer(async () =>
      bindPrivateResponseRelease(
        new Response(
          new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode('PRIVATE_RELEASE_CANARY'));
              bodyReady.resolve();
              await finishBody.promise;
              events.push('body-finished');
              controller.close();
            },
          }),
        ),
        async (enqueue) => {
          guardCalls++;
          events.push('guard');
          if (!allowed) throw Error('PRIVATE_REASON');
          enqueue();
        },
      ),
    );
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const pending = fetch('http://127.0.0.1:' + server.address().port + '/private');
      await bodyReady.promise;
      assert.equal(guardCalls, 0);
      finishBody.resolve();
      const response = await pending,
        text = await response.text();
      assert.equal(response.status, allowed ? 200 : 403);
      assert.deepEqual(events, ['body-finished', 'guard']);
      assert.equal(guardCalls, 1);
      if (allowed) assert.equal(text, 'PRIVATE_RELEASE_CANARY');
      else assert.doesNotMatch(text, /CANARY|PRIVATE_REASON/);
    } finally {
      finishBody.resolve();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });
test('a consumed response capability never falls back to an ordinary second enqueue', async () => {
  let sent = 0;
  const response = bindPrivateResponseRelease(new Response('private'), async (enqueue) =>
    enqueue(),
  );
  await releasePrivateResponse(response, () => sent++);
  await assert.rejects(releasePrivateResponse(response, () => sent++));
  assert.equal(sent, 1);
});
