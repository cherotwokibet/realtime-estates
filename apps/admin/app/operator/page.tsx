import OperatorWorkspace from '../../components/OperatorWorkspace';
import { operatorWebIdentityConfig } from '../../lib/operator-identity';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Platform operator workspace',
  robots: { index: false, follow: false },
};
export default function OperatorPage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      style={{ maxWidth: 1000, margin: '2rem auto', padding: '1.5rem' }}
    >
      <h1>Platform operator workspace</h1>
      {operatorWebIdentityConfig() ? (
        <OperatorWorkspace />
      ) : (
        <p>Operator workspace is unavailable here.</p>
      )}
    </main>
  );
}
