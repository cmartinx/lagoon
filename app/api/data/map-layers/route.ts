import { NextResponse } from 'next/server';

import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const orchestrator = getOrchestrator();
  await orchestrator.ensureFresh();

  const { searchParams } = new URL(request.url);
  const layer = searchParams.get('layer') ?? 'all';

  const geo = orchestrator.getMapLayers(layer);

  return NextResponse.json(
    {
      timestamp: new Date().toISOString(),
      layer,
      geo,
    },
    {
      headers: {
        'Cache-Control': 'public, max-age=12, stale-while-revalidate=20',
      },
    },
  );
}
