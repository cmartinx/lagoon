import { NextResponse } from 'next/server';

import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const orchestrator = getOrchestrator();
  await orchestrator.ensureFresh();

  const { searchParams } = new URL(request.url);
  const category = searchParams.get('category') ?? 'all';

  const geo = orchestrator.getMapLayers(category);

  return NextResponse.json(geo, {
    headers: {
      'Cache-Control': 'public, max-age=12, stale-while-revalidate=20',
    },
  });
}
