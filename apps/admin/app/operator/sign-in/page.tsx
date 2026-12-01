import SignInPanel from '@realtor/browser-auth';
import { operatorWebIdentityConfig } from '../../../lib/operator-identity';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Platform operator sign in',
  robots: { index: false, follow: false },
};
export default function OperatorSignIn() {
  const config = operatorWebIdentityConfig();
  return (
    <main id="main" tabIndex={-1}>
      {config ? (
        <SignInPanel
          config={config}
          profile="operator"
          title="Platform operator sign in"
          continueHref="/operator"
        />
      ) : (
        <section style={{ maxWidth: 480, margin: '4rem auto', padding: '1.5rem' }}>
          <h1>Operator sign-in is unavailable here.</h1>
          <p>Ask the platform owner to complete setup.</p>
        </section>
      )}
    </main>
  );
}
