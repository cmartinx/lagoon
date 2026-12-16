import { generateSituationalBrief } from '@/lib/brief';
import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { computeCanaryComposite } from '@/lib/canary/composite';
import { computeCanarySignals } from '@/lib/canary/signals';
import { getOrchestrator } from '@/lib/orchestrator';

declare global {
  // eslint-disable-next-line no-var
  var __lagoonBriefCache:
    | {
        generatedAt: number;
        text: string;
      }
    | undefined;
}

const BRIEF_TTL_MS = 30 * 60_000;

export const runtime = 'nodejs';
// Live data: without this Next.js prerenders the route once at build time and serves that frozen copy.
export const dynamic = 'force-dynamic';

export async function GET() {
  if (global.__lagoonBriefCache && Date.now() - global.__lagoonBriefCache.generatedAt < BRIEF_TTL_MS) {
    return Response.json({
      timestamp: new Date(global.__lagoonBriefCache.generatedAt).toISOString(),
      brief: global.__lagoonBriefCache.text,
      cached: true,
    }, {
      headers: {
        'Cache-Control': getEdgeCacheHeader('ai-brief'),
      },
    });
  }

  const orchestrator = getOrchestrator();
  await orchestrator.ensureFresh();

  const status = orchestrator.getStatus();
  const data = orchestrator.getAllData();

  const canaryInput = Object.fromEntries(status.map((source) => [source.id, data[source.id] ?? null]));
  const signals = computeCanarySignals(canaryInput);
  const composite = computeCanaryComposite(signals);

  const alerts = orchestrator.getAlerts().slice(0, 10);
  const news = [
    ...(((data.gdelt?.data as Array<Record<string, unknown>> | undefined) ?? []).slice(0, 3).map((item) => ({
      title: String(item.title ?? 'News item'),
      source: String(item.domain ?? 'GDELT'),
    }))),
    ...((((data['rss-feeds']?.data as Array<Record<string, unknown>> | undefined) ?? []).slice(0, 3).map((item) => ({
      title: String(item.title ?? 'RSS item'),
      source: String(item.source ?? 'RSS'),
    })))),
  ].slice(0, 5);

  const marketMoves = (((data.polymarket?.data as Array<Record<string, unknown>> | undefined) ?? [])
    .slice(0, 5)
    .map((item) => ({
      question: String(item.question ?? 'Market move'),
      probability: typeof item.yesProbability === 'number' ? item.yesProbability : undefined,
    })));

  const brief = await generateSituationalBrief({
    canary: {
      score: composite.score,
      status: composite.status,
      summary: composite.summary,
    },
    alerts,
    topNews: news,
    marketMoves,
  });

  global.__lagoonBriefCache = {
    generatedAt: Date.now(),
    text: brief,
  };

  return Response.json({
    timestamp: new Date(global.__lagoonBriefCache.generatedAt).toISOString(),
    brief,
    cached: false,
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('ai-brief'),
    },
  });
}
