import { discoveryState, lookAtHoldout, promoteFinding, runScan, saveCriteria, setMechanism } from '@/lib/research/discovery-store';
import { refreshWeather } from '@/lib/research/weather';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET() {
  try {
    return Response.json({ discovery: discoveryState() }, noStore);
  } catch (error) {
    console.error('[LAGOON] discovery read failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Discovery could not be read.' }, { status: 500 });
  }
}

// Nothing here places a trade. "promote" writes a hypothesis; with paper: true it also enrols it for
// pretend trading in the paper ledger.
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
      case 'scan':
        outcome = runScan();
        break;
      case 'criteria':
        outcome = saveCriteria(body.criteria);
        break;
      case 'weather':
        outcome = await refreshWeather();
        break;
      case 'holdout':
        outcome = lookAtHoldout(String(body.key ?? ''));
        break;
      case 'mechanism':
        outcome = setMechanism(String(body.key ?? ''), body.tag === 'plausible' ? 'plausible' : 'none', String(body.note ?? ''));
        break;
      case 'promote':
        outcome = promoteFinding(String(body.key ?? ''), { paper: body.paper === true });
        break;
      default:
        return Response.json({ error: 'Unknown action.' }, { status: 400 });
    }
    if (typeof outcome === 'string') return Response.json({ error: outcome, discovery: discoveryState() }, { status: 400 });
    return Response.json({ discovery: discoveryState(), outcome: body.action === 'scan' ? undefined : outcome }, noStore);
  } catch (error) {
    console.error('[LAGOON] discovery action failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'That could not be done.' }, { status: 500 });
  }
}
