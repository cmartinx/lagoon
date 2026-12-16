import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';
// Live data: without this Next.js prerenders the route once at build time and serves that frozen copy.
export const dynamic = 'force-dynamic';

export async function GET() {
  const orchestrator = getOrchestrator();
  await Promise.all([
    orchestrator.ensureFresh('weather-alerts'),
    orchestrator.ensureFresh('space-weather'),
  ]);

  return Response.json({
    nws: orchestrator.getData('weather-alerts'),
    spaceWeather: orchestrator.getData('space-weather'),
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('weather', 'public, s-maxage=300, stale-while-revalidate=600'),
    },
  });
}
