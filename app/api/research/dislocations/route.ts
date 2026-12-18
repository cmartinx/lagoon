import { scanDislocations } from '@/lib/research/dislocation';
import { loadAllSeries } from '@/lib/research/series-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const prices = loadAllSeries().filter((item) => item.kind === 'price');
    return Response.json(scanDislocations(prices), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[LAGOON] dislocation scan failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The scan could not be run.' }, { status: 500 });
  }
}
