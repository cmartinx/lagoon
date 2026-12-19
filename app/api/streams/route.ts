import { getStreams } from '@/lib/streams/live';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await getStreams(), { headers: { 'Cache-Control': 'no-store' } });
}
