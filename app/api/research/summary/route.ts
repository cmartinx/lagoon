import { loadSummary } from '@/lib/research/queries';
import { eiaKeyed, fredKeyed } from '@/lib/streams/sources';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return Response.json({ ...loadSummary(), keys: { fred: fredKeyed(), eia: eiaKeyed() } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[LAGOON] research summary failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The research store could not be opened.' }, { status: 500 });
  }
}
