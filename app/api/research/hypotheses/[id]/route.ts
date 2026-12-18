import { STATUSES, getHypothesis, runHypothesis, updateHypothesis, type HypothesisStatus } from '@/lib/research/hypothesis-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'no-store' } };
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const { id } = await context.params;
  const hypothesis = getHypothesis(id);
  return hypothesis ? Response.json({ hypothesis }, noStore) : Response.json({ error: 'Not found.' }, { status: 404 });
}

// Run a test. Every run is kept.
export async function POST(_request: Request, context: Context) {
  const { id } = await context.params;
  try {
    const hypothesis = runHypothesis(id);
    return hypothesis ? Response.json({ hypothesis }, noStore) : Response.json({ error: 'Not found.' }, { status: 404 });
  } catch (error) {
    console.error('[LAGOON] hypothesis test failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The test could not be run.' }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Bad request.' }, { status: 400 });
  }
  const status = body.status === undefined ? undefined : String(body.status);
  if (status && !STATUSES.includes(status as HypothesisStatus)) return Response.json({ error: 'Unknown status.' }, { status: 400 });
  const hypothesis = updateHypothesis(id, {
    status: status as HypothesisStatus | undefined,
    notes: body.notes === undefined ? undefined : String(body.notes).slice(0, 4000),
  });
  return hypothesis ? Response.json({ hypothesis }, noStore) : Response.json({ error: 'Not found.' }, { status: 404 });
}
