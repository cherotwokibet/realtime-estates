import { hostedIdentity } from '../../../lib/hosted-identity';
import {
  ownerInvitationPreviewConfigured,
  ownerInvitationPreviewBoundary,
} from '../../../lib/owner-invitation-preview';
import {
  companySupportGatewayConfigured,
  companySupportIdentityBoundary,
} from '../../../lib/company-support-identity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handle = (request: Request) =>
  ownerInvitationPreviewConfigured()
    ? ownerInvitationPreviewBoundary(request)
    : companySupportGatewayConfigured()
      ? companySupportIdentityBoundary(request)
      : hostedIdentity.handle(request);
export const GET = handle;
export const POST = handle;
