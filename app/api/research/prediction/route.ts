import { scanPredictionMarkets } from '@/lib/prediction/scan';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const force = new URL(request.url).searchParams.get('refresh') === '1';
    return Response.json(await scanPredictionMarkets(force), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[LAGOON] prediction-market scan failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The scan could not be run.' }, { status: 500 });
  }
}
