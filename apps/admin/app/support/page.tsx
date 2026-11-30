import SupportWorkspace from '../../components/SupportWorkspace.tsx';
import { supportPreviewConfiguration } from '../../lib/support-preview-server.ts';
export const dynamic = 'force-dynamic';
export default function Support() {
  let instance: string | null = null;
  try {
    instance = supportPreviewConfiguration('company').instanceId;
    supportPreviewConfiguration('operator');
  } catch {}
  return (
    <main style={{ maxWidth: 1100, margin: '2rem auto', padding: '1rem' }}>
      <a href="/">Staff workspace</a>
      <h1>Company support consent</h1>
      <p>
        Synthetic local preview. Company admin approval grants a named operator access to listing
        counts until expiry or revocation. Company and operator identities are configured separately
        by the local server.
      </p>
      {instance ? (
        <SupportWorkspace instanceId={instance} />
      ) : (
        <section role="alert">
          <h2>Support preview unavailable</h2>
          <p>
            No previous private records are displayed. Enable the reviewed local synthetic
            configuration to continue.
          </p>
        </section>
      )}
    </main>
  );
}
