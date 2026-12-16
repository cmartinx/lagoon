import { NextResponse } from 'next/server';

import { getEdgeCacheHeaderForSource } from '@/lib/cache/edge-ttls';
import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';

export async function GET(
  _request: Request,
  context: { params: Promise<{ sourceId: string }> },
) {
  const { sourceId } = await context.params;
  const orchestrator = getOrchestrator();

  if (!orchestrator.getSourceIds().includes(sourceId)) {
    return NextResponse.json(
      {
        error: `Unknown source '${sourceId}'`,
        availableSources: orchestrator.getSourceIds(),
      },
      { status: 404 },
    );
  }

  await orchestrator.ensureFresh(sourceId);
  const data = orchestrator.getData(sourceId);
  const sourceStatus = orchestrator.getStatus().find((item) => item.id === sourceId);

  return NextResponse.json(
    {
      sourceId,
      status: sourceStatus,
      result: data,
    },
    {
      headers: {
        'Cache-Control': getEdgeCacheHeaderForSource(sourceId),
      },
    },
  );
}
