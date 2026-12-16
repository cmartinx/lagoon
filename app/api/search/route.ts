import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { getOrchestrator } from '@/lib/orchestrator';
import { runUnifiedSearch } from '@/lib/search';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (!query) {
    return Response.json({ query, results: [] }, {
      headers: {
        'Cache-Control': getEdgeCacheHeader('search', 'public, s-maxage=15, stale-while-revalidate=30'),
      },
    });
  }

  const orchestrator = getOrchestrator();
  await orchestrator.ensureFresh();

  const results = runUnifiedSearch(
    query,
    orchestrator
      .getStatus()
      .map((source) => ({
        sourceId: source.id,
        sourceName: source.name,
        result: orchestrator.getData(source.id),
      })),
  );

  return Response.json({
    timestamp: new Date().toISOString(),
    query,
    count: results.length,
    results,
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('search', 'public, s-maxage=15, stale-while-revalidate=30'),
    },
  });
}
