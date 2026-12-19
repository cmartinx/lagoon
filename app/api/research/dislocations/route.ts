import { scanDislocations } from '@/lib/research/dislocation';
import { loadAllSeries } from '@/lib/research/series-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    // Prices pair with prices and rates with rates. A spread that is itself built from two of the
    // other rates is left out, since pairing it with its own legs measures nothing new.
    const candidates = loadAllSeries().flatMap((item) =>
      (item.kind === 'price' || item.kind === 'rate' || item.kind === 'odds') && !item.derived ? [{ ...item, kind: item.kind }] : [],
    );
    return Response.json(scanDislocations(candidates), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[LAGOON] dislocation scan failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The scan could not be run.' }, { status: 500 });
  }
}
