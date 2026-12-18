import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, Socket } from 'node:net';
import { reserveLoopbackPort } from './loopback-port.mjs';

test(
  'held reservation rejects stray TCP clients so confirmed release cannot hang on their sockets',
  { timeout: 5000 },
  async () => {
    const reserved = await reserveLoopbackPort(),
      socket = new Socket();
    try {
      const ended = new Promise((resolve, reject) => {
        socket.once('close', resolve);
        socket.once('error', (e) => {
          if (e.code !== 'ECONNRESET') reject(e);
        });
      });
      socket.connect(reserved.port, '127.0.0.1');
      await ended;
      assert.equal(socket.destroyed, true);
      await reserved.release();
    } finally {
      socket.destroy();
      await reserved.release();
    }
  },
);

test('explicit original port refuses a second reservation and is reused only after release', async () => {
  const first = await reserveLoopbackPort();
  let second;
  try {
    await assert.rejects(reserveLoopbackPort(first.port), (e) => e.code === 'EADDRINUSE');
    await first.release();
    second = await reserveLoopbackPort(first.port);
    assert.equal(second.port, first.port);
    await assert.rejects(reserveLoopbackPort(first.port), (e) => e.code === 'EADDRINUSE');
  } finally {
    await first.release();
    await second?.release();
  }
});
test('invalid explicit ports refuse before opening a listener', async () => {
  for (const port of [-1, 65536, 1.5, NaN, Infinity, '0', null, {}, []])
    await assert.rejects(reserveLoopbackPort(port));
});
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
