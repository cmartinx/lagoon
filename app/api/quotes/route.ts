import { getQuotes } from '@/lib/markets/quotes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await getQuotes(), { headers: { 'Cache-Control': 'no-store' } });
}
