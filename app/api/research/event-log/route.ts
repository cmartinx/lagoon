import type { NextRequest } from 'next/server';

import { loadCoverage, loadEventLog, loadRevisions } from '@/lib/research/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LAYER_PATTERN = /^[a-z0-9-]{2,40}$/;

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  try {
    const eventId = params.get('revisions');
    if (eventId) return Response.json({ revisions: loadRevisions(eventId.slice(0, 300)) }, { headers: { 'Cache-Control': 'no-store' } });

    const layer = params.get('layer') || undefined;
    if (layer && !LAYER_PATTERN.test(layer)) return Response.json({ error: 'Unknown event type' }, { status: 400 });
    const offset = Number(params.get('offset'));
    const events = loadEventLog({
      layer,
      search: params.get('q')?.trim().slice(0, 80) || undefined,
      liveOnly: params.get('liveOnly') === '1',
      limit: Number(params.get('limit')) || 100,
      offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
    });
    return Response.json({ coverage: loadCoverage(), events }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[LAGOON] event log failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The event log could not be read.' }, { status: 500 });
  }
}
