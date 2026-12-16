import { getEdgeCacheHeader } from '@/lib/cache/edge-ttls';
import { computeCanaryComposite } from '@/lib/canary/composite';
import { getCanaryHistory, pushCanaryHistory } from '@/lib/canary/history';
import { computeCanarySignals } from '@/lib/canary/signals';
import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';

export async function GET() {
  const orchestrator = getOrchestrator();
  await orchestrator.ensureFresh();

  const status = orchestrator.getStatus();
  const data = orchestrator.getAllData();

  const canaryInput = Object.fromEntries(
    status.map((source) => [source.id, data[source.id] ?? null]),
  );

  const signals = computeCanarySignals(canaryInput);
  const composite = computeCanaryComposite(signals);

  const history = pushCanaryHistory({
    timestamp: new Date().toISOString(),
    score: composite.score,
    status: composite.status,
  });

  return Response.json({
    timestamp: new Date().toISOString(),
    composite,
    signals,
    history: history.slice(-168),
  }, {
    headers: {
      'Cache-Control': getEdgeCacheHeader('canary', 'public, s-maxage=30, stale-while-revalidate=60'),
    },
  });
}

export async function POST() {
  return Response.json({ history: getCanaryHistory() }, {
    headers: {
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}
