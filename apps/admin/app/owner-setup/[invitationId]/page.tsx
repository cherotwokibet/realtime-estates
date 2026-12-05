import { notFound } from 'next/navigation';
import SignInPanel from '@realtor/browser-auth';
import { ownerInvitationPreviewPage } from '../../../lib/owner-invitation-preview';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Accept owner invitation',
  robots: { index: false, follow: false },
};
export default async function OwnerSetup({
  params,
}: {
  params: Promise<{ invitationId: string }>;
}) {
  const { invitationId } = await params;
  const settings = ownerInvitationPreviewPage(invitationId);
  if (!settings) notFound();
  return (
    <SignInPanel
      config={settings.config}
      ownerInvitation={settings.ownerInvitation}
      title="Accept owner invitation"
      continueHref="/"
    />
  );
}
