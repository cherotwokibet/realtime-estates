import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { reserveLoopbackPort } from './loopback-port.mjs';
test('held child port cannot be reused by a fixture and becomes bindable only after explicit release', async () => {
  const reserved = await reserveLoopbackPort(),
    fixture = createServer(),
    collision = createServer();
  try {
    await new Promise((resolve, reject) => {
      fixture.once('error', reject);
      fixture.listen(0, '127.0.0.1', resolve);
    });
    assert.notEqual(fixture.address().port, reserved.port);
    await assert.rejects(
      new Promise((resolve, reject) => {
        collision.once('error', reject);
        collision.listen(reserved.port, '127.0.0.1', resolve);
      }),
      (error) => error.code === 'EADDRINUSE',
    );
    await reserved.release();
    await reserved.release();
    await new Promise((resolve, reject) => {
      collision.removeAllListeners('error');
      collision.once('error', reject);
      collision.listen(reserved.port, '127.0.0.1', resolve);
    });
    assert.equal(collision.address().port, reserved.port);
  } finally {
    await reserved.release();
    for (const server of [fixture, collision])
      if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
});
