import { NextResponse } from 'next/server';

import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';
// Live data: without this Next.js prerenders the route once at build time and serves that frozen copy.
export const dynamic = 'force-dynamic';

export async function GET() {
  const orchestrator = getOrchestrator();
  await orchestrator.ensureFresh();

  return NextResponse.json(
    {
      timestamp: new Date().toISOString(),
      sources: orchestrator.getStatus(),
    },
    {
      headers: {
        'Cache-Control': 'public, max-age=10, stale-while-revalidate=20',
      },
    },
  );
}
