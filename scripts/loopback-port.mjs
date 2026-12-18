import { createServer } from 'node:net';
/** Keep a loopback reservation while other owned fixture servers start. Release immediately before child bind. */
export async function reserveLoopbackPort(requestedPort = 0) {
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535)
    throw Error('A valid synthetic loopback port is required.');
  // A held reservation serves nothing and must not retain stray client sockets.
  const server = createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  let closing;
  return Object.freeze({
    port,
    release() {
      return (closing ??= new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ));
    },
  });
}
