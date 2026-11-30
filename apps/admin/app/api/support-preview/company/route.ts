import { supportPreviewBoundary } from '../../../../lib/support-preview-server.ts';
export const dynamic = 'force-dynamic';
export const GET = (r: Request) => supportPreviewBoundary(r, 'company');
export const POST = GET;
