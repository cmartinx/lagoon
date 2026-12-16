import { getOrchestrator } from '@/lib/orchestrator';
import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';

export const runtime = 'nodejs';
// Live data: without this Next.js prerenders the route once at build time and serves that frozen copy.
export const dynamic = 'force-dynamic';

export async function GET() {
  const orchestrator = getOrchestrator();
  await Promise.all([
    orchestrator.ensureFresh('rss-feeds'),
    orchestrator.ensureFresh('gdelt'),
    orchestrator.ensureFresh('who'),
  ]);

  return Response.json({
    timestamp: new Date().toISOString(),
    rss: orchestrator.getData('rss-feeds'),
    gdelt: orchestrator.getData('gdelt'),
    who: orchestrator.getData('who'),
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('news/rss'),
    },
  });
}
