import { createServer } from 'node:net';
/** Keep a loopback reservation while other owned fixture servers start. Release immediately before child bind. */
export async function reserveLoopbackPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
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
