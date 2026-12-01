import CompanySupportWorkspace from '../../../components/CompanySupportWorkspace';
import { companySupportWebConfig } from '../../../lib/company-support-identity';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Company support approvals',
  robots: { index: false, follow: false },
};
export default function CompanySupportPage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      style={{ maxWidth: 1000, margin: '2rem auto', padding: '1.5rem' }}
    >
      <h1>Company support approvals</h1>
      {companySupportWebConfig() ? (
        <CompanySupportWorkspace />
      ) : (
        <p>Company support approvals are unavailable here.</p>
      )}
    </main>
  );
}
