import { contractsForEvent } from '@/lib/contracts/reverse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Read-only: the open contracts one event may affect, each with a score and its reasons.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const title = (params.get('title') ?? '').slice(0, 300);
  const layer = (params.get('layer') ?? '').slice(0, 40);
  if (!title || !layer) return Response.json({ error: 'An event needs a title and a type.' }, { status: 400 });

  const number = (name: string) => {
    const raw = params.get(name);
    const value = raw === null || raw === '' ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  };
  const time = number('time');

  try {
    const result = await contractsForEvent({
      id: (params.get('id') ?? `${layer}:${title}`).slice(0, 300),
      layer,
      title,
      lat: number('lat'),
      lng: number('lng'),
      magnitude: number('magnitude'),
      time: time !== null && time > 0 ? Math.min(time, Date.now()) : Date.now(),
    });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[LAGOON] contracts for event failed —', error instanceof Error ? error.message : error);
    return Response.json({ error: 'The venues could not be read.' }, { status: 502 });
  }
}
