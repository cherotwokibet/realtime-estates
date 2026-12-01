import SignInPanel from '@realtor/browser-auth';
import { companySupportWebConfig } from '../../../../lib/company-support-identity';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Company support approval sign in',
  robots: { index: false, follow: false },
};
export default function CompanySupportSignIn() {
  const config = companySupportWebConfig();
  return (
    <main id="main" tabIndex={-1}>
      {config ? (
        <SignInPanel
          config={config}
          title="Company support approval sign in"
          continueHref="/company/support"
        />
      ) : (
        <section style={{ maxWidth: 480, margin: '4rem auto', padding: '1.5rem' }}>
          <h1>Company support sign-in is unavailable here.</h1>
          <p>Ask your company administrator to complete setup.</p>
        </section>
      )}
    </main>
  );
}
