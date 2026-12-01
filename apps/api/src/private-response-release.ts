/** Process-local capability, never selected by an HTTP header or serialized into the response. */
type Release = (enqueue: () => void) => Promise<void>;
const releases = new WeakMap<Response, Release>();
export function bindPrivateResponseRelease(response: Response, release: Release): Response {
  if (releases.has(response)) throw Error('Private response already bound.');
  releases.set(response, release);
  return response;
}
/** The original response must reach this bridge; cloning/rewrapping is not a supported adapter. */
export async function releasePrivateResponse(response: Response, enqueue: () => void) {
  const release = releases.get(response);
  if (!release) {
    enqueue();
    return;
  }
  // Keep a refusal sentinel so consuming the capability twice can never become an unguarded write.
  releases.set(response, async () => {
    throw Error('Private response already consumed.');
  });
  let sent = false;
  await release(() => {
    if (sent) throw Error('Private response already enqueued.');
    sent = true;
    enqueue();
  });
  if (!sent) throw Error('Private response was not released.');
}
