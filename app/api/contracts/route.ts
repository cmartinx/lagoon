import { listContracts } from '@/lib/contracts/browse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Read-only: lists open prediction-market contracts. Nothing in Lagoon can place an order.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    const list = await listContracts({
      query: params.get('q')?.slice(0, 120) || undefined,
      topic: params.get('topic')?.slice(0, 40) || undefined,
      venue: params.get('venue')?.slice(0, 20) || undefined,
    });
    return Response.json(list, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[LAGOON] contract list failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The venues could not be read.' }, { status: 502 });
  }
}
