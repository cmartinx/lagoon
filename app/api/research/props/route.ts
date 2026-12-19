import { loadMarkets, loadPregameQuotes } from '@/lib/props/history';
import { enrolPattern, paperPass, propsState, refreshLive, retirePattern, runAnalysis } from '@/lib/props/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET() {
  try {
    return Response.json({ props: propsState() }, noStore);
  } catch (error) {
    console.error('[LAGOON] props read failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Player props could not be read.' }, { status: 500 });
  }
}

// Nothing here places a trade or needs a Kalshi account. "enrol" starts pretend trades in the props
// paper book for a pattern that passed every required check; "paper" runs one pass of that book.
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
      case 'analyze':
        outcome = runAnalysis();
        break;
      case 'live':
        outcome = await refreshLive();
        break;
      case 'update':
        // New results and prices since the last load. The first full load is long: use the terminal.
        await loadMarkets();
        await loadPregameQuotes({ limit: 6000 });
        outcome = runAnalysis();
        break;
      case 'enrol':
        outcome = enrolPattern(String(body.key ?? ''));
        break;
      case 'retire':
        outcome = retirePattern(String(body.key ?? ''));
        break;
      case 'paper':
        outcome = await paperPass();
        break;
      default:
        return Response.json({ error: 'Unknown action.' }, { status: 400 });
    }
    if (typeof outcome === 'string') return Response.json({ error: outcome, props: propsState() }, { status: 400 });
    return Response.json({ props: propsState() }, noStore);
  } catch (error) {
    console.error('[LAGOON] props action failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'That could not be done. Kalshi may be unreachable.' }, { status: 502 });
  }
}
