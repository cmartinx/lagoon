import { CHOKEPOINTS } from '@/lib/data/trade-routes';
import { INSTRUMENTS } from '@/lib/markets/instruments';
import { parseSpec } from '@/lib/research/hypothesis';
import { createHypothesis, getHypothesis, listHypotheses } from '@/lib/research/hypothesis-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'no-store' } };

export async function GET() {
  try {
    return Response.json({ hypotheses: listHypotheses() }, noStore);
  } catch (error) {
    console.error('[LAGOON] hypotheses list failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Hypotheses could not be read.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Bad request.' }, { status: 400 });
  }
  const title = String(body.title ?? '').trim().slice(0, 200);
  if (!title) return Response.json({ error: 'Give the hypothesis a one-line statement.' }, { status: 400 });
  const spec = parseSpec(body.spec, { instruments: INSTRUMENTS.map((item) => item.id), chokepoints: CHOKEPOINTS.map((point) => point.id) });
  if (typeof spec === 'string') return Response.json({ error: spec }, { status: 400 });
  const parentId = body.parentId ? String(body.parentId) : null;
  if (parentId && !getHypothesis(parentId)) return Response.json({ error: 'Unknown earlier version.' }, { status: 400 });

  try {
    const hypothesis = createHypothesis({ title, rationale: String(body.rationale ?? '').slice(0, 4000), spec, parentId });
    return Response.json({ hypothesis }, noStore);
  } catch (error) {
    console.error('[LAGOON] hypothesis create failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The hypothesis could not be saved.' }, { status: 500 });
  }
}
