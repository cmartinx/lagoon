import type { NextRequest } from 'next/server';

import { lagProfile, scanCorrelations, tradingCalendar, type SeriesKind } from '@/lib/research/correlation';
import { loadAllSeries } from '@/lib/research/series-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  try {
    const series = loadAllSeries();

    // With a and b given, return the full lead/lag profile for that one pair.
    const a = series.find((item) => item.id === params.get('a'));
    const b = series.find((item) => item.id === params.get('b'));
    if (a && b) {
      return Response.json({ a: a.label, b: b.label, profile: lagProfile(a, b, 10, tradingCalendar(series)) }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const focus = params.get('focus');
    const kinds: SeriesKind[] = ['price', 'rate', 'attention', 'report', 'odds'];
    const result = scanCorrelations(series, { focus: kinds.find((kind) => kind === focus) });
    return Response.json(
      { ...result, series: series.map((item) => ({ id: item.id, label: item.label, kind: item.kind, days: item.points.length })) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[LAGOON] correlation scan failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The scan could not be run.' }, { status: 500 });
  }
}
