import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';
// Live data: without this Next.js prerenders the route once at build time and serves that frozen copy.
export const dynamic = 'force-dynamic';

export async function GET() {
  const orchestrator = getOrchestrator();
  await orchestrator.ensureFresh();

  return Response.json({
    timestamp: new Date().toISOString(),
    summary: {
      total: orchestrator.getStatus().length,
      healthy: orchestrator.getStatus().filter((source) => source.status === 'fresh').length,
    },
    sources: orchestrator.getStatus(),
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('status', 'public, s-maxage=30, stale-while-revalidate=60'),
    },
  });
}
