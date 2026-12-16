import { NextResponse } from 'next/server';

import { getOrchestrator } from '@/lib/orchestrator';

export const runtime = 'nodejs';
// Live data: without this Next.js prerenders the route once at build time and serves that frozen copy.
export const dynamic = 'force-dynamic';

export async function GET() {
  const orchestrator = getOrchestrator();
  await orchestrator.ensureFresh();

  const status = orchestrator.getStatus();
  const data = orchestrator.getAllData();
  const alerts = orchestrator.getAlerts();

  return NextResponse.json(
    {
      timestamp: new Date().toISOString(),
      status,
      summary: {
        totalSources: status.length,
        fresh: status.filter((item) => item.status === 'fresh').length,
        stale: status.filter((item) => item.status === 'stale').length,
        error: status.filter((item) => item.status === 'error').length,
        disabled: status.filter((item) => item.status === 'disabled').length,
        alerts: alerts.length,
      },
      data,
    },
    {
      headers: {
        'Cache-Control': 'public, max-age=10, stale-while-revalidate=20',
      },
    },
  );
}
