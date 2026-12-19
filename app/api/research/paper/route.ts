import { paperView, placeManualOrder, requestClose, setTradeNotional } from '@/lib/paper/ledger';
import { paperTick } from '@/lib/paper/tick';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET() {
  try {
    return Response.json({ paper: paperView() }, noStore);
  } catch (error) {
    console.error('[LAGOON] paper ledger read failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The paper ledger could not be read.' }, { status: 500 });
  }
}

// Every action here changes pretend positions only. Nothing reaches a broker.
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Bad request.' }, { status: 400 });
  }

  try {
    let outcome: unknown;
    switch (body.action) {
      case 'order':
        outcome = placeManualOrder({
          instrument: String(body.instrument ?? ''),
          direction: body.direction === 'short' ? 'short' : 'long',
          notional: Number(body.notional),
          horizonDays: body.horizonDays === undefined || body.horizonDays === null || body.horizonDays === '' ? null : Number(body.horizonDays),
          note: body.note === undefined ? undefined : String(body.note),
        });
        break;
      case 'close':
        outcome = requestClose(String(body.id ?? ''));
        break;
      case 'size':
        outcome = setTradeNotional(Number(body.notional));
        break;
      case 'tick':
        outcome = await paperTick();
        break;
      default:
        return Response.json({ error: 'Unknown action.' }, { status: 400 });
    }
    if (typeof outcome === 'string') return Response.json({ error: outcome }, { status: 400 });
    return Response.json({ paper: paperView(), outcome }, noStore);
  } catch (error) {
    console.error('[LAGOON] paper ledger action failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'That could not be done.' }, { status: 500 });
  }
}
