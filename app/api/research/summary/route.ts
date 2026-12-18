import { loadSummary } from '@/lib/research/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return Response.json(loadSummary(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[LAGOON] research summary failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The research store could not be opened.' }, { status: 500 });
  }
}
