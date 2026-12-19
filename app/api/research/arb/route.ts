import { arbPass, arbView, markAlerted, reviewPair, type ReviewVerdict } from '@/lib/prediction/arb';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET() {
  try {
    return Response.json({ arb: arbView() }, noStore);
  } catch (error) {
    console.error('[LAGOON] arbitrage log read failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The arbitrage log could not be read.' }, { status: 500 });
  }
}

// Read-only towards the venues: these actions re-read public prices or annotate Lagoon's own log.
// Nothing here places an order.
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Bad request.' }, { status: 400 });
  }

  try {
    let outcome: unknown = true;
    switch (body.action) {
      case 'pass':
        outcome = await arbPass({ discover: body.discover === true ? true : 'auto' });
        break;
      case 'review':
        outcome = reviewPair({ pairId: String(body.pairId ?? ''), verdict: String(body.verdict ?? '') as ReviewVerdict | 'clear', note: body.note === undefined ? undefined : String(body.note), by: 'you' });
        break;
      case 'seen':
        markAlerted(Array.isArray(body.ids) ? body.ids.map(Number).filter((id) => Number.isInteger(id)) : []);
        break;
      default:
        return Response.json({ error: 'Unknown action.' }, { status: 400 });
    }
    if (typeof outcome === 'string') return Response.json({ error: outcome }, { status: 400 });
    return Response.json({ arb: arbView(), outcome }, noStore);
  } catch (error) {
    console.error('[LAGOON] arbitrage action failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'That could not be done.' }, { status: 500 });
  }
}
