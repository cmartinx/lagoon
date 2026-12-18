import type { NextRequest } from 'next/server';

import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { INSTRUMENTS } from '@/lib/markets/instruments';
import { runEventStudy } from '@/lib/research/event-study';
import { loadEvents, loadPrices } from '@/lib/research/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LAYER_PATTERN = /^[a-z0-9-]{2,40}$/;

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const layer = params.get('layer') ?? '';
  const instrument = INSTRUMENTS.find((item) => item.id === params.get('instrument'));
  const near = params.get('near') || undefined;

  if (!LAYER_PATTERN.test(layer)) return Response.json({ error: 'Unknown event type' }, { status: 400 });
  if (!instrument) return Response.json({ error: 'Unknown instrument' }, { status: 400 });
  if (near && !CHOKEPOINTS.some((point) => point.id === near)) {
    return Response.json({ error: 'Unknown chokepoint' }, { status: 400 });
  }

  const minMagnitude = Number(params.get('minMagnitude'));
  const clusterDays = Math.min(60, Math.max(0, Number(params.get('clusterDays') ?? 5) || 0));

  try {
    const events = loadEvents({
      layer,
      minMagnitude: Number.isFinite(minMagnitude) && minMagnitude > 0 ? minMagnitude : undefined,
      nearChokepoint: near,
      includeBackfilled: params.get('liveOnly') !== '1',
    });
    const prices = loadPrices(instrument.symbol);
    const result = runEventStudy(events, prices, { clusterDays });

    return Response.json(
      { instrument: { id: instrument.id, name: instrument.name, symbol: instrument.symbol }, eventsMatched: events.length, ...result },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[LAGOON] event study failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The study could not be run.' }, { status: 500 });
  }
}
