import { buildContractIntel } from '@/lib/contracts/intel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ venue: string; id: string }> };

// Read-only: one contract with everything Lagoon links to it.
export async function GET(_request: Request, context: Context) {
  const { venue, id } = await context.params;
  if (!/^[a-z]{2,20}$/.test(venue) || !/^[A-Za-z0-9._-]{1,120}$/.test(id)) {
    return Response.json({ error: 'That is not a contract address.' }, { status: 400 });
  }
  try {
    return Response.json(await buildContractIntel(venue, id), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    console.error('[LAGOON] contract intel failed —', message);
    const missing = /not found|not a /.test(message);
    return Response.json({ error: missing ? 'That contract was not found on the venue.' : `The contract could not be read (${message}).` }, { status: missing ? 404 : 502 });
  }
}
