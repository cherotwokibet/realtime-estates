import { supportDisplayLeaseRequest } from '../../../../../lib/support-display-lease-server.ts';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = (request: Request) => supportDisplayLeaseRequest(request);
