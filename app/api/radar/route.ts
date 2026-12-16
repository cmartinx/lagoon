import { TTLCache } from '@/lib/cache';
import { fetchJson } from '@/lib/utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RainViewerResponse {
  host?: string;
  radar?: {
    past?: Array<{ time: number; path: string }>;
    nowcast?: Array<{ time: number; path: string }>;
  };
  satellite?: {
    infrared?: Array<{ time: number; path: string }>;
  };
  generated?: number;
}

const cache = new TTLCache<RainViewerResponse>();

export async function GET() {
  const cached = cache.get('frames');
  if (cached) {
    return Response.json(cached, {
      headers: {
        'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
      },
    });
  }

  let payload: RainViewerResponse;
  try {
    payload = await fetchJson<RainViewerResponse>('https://api.rainviewer.com/public/weather-maps.json', undefined, 12_000);
  } catch (error) {
    // Upstream down: return an empty frame list (uncached) instead of a 500.
    console.error('[LAGOON] radar: upstream failed —', error instanceof Error ? error.message : error);
    return Response.json({ radar: { past: [], nowcast: [] } } satisfies RainViewerResponse, {
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  cache.set('frames', payload, 5 * 60_000);

  return Response.json(payload, {
    headers: {
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
    },
  });
}
